// Abruf der ICATMAR-Daten (CC BY 4.0): Kuestenradar (Messung) und Meeresmodell (Prognose)
const ERDDAP = 'https://erddap.icatmar.cat/erddap/griddap/';
export const BOX = { lat: [41.77, 41.92], lon: [3.19, 3.30], near: 3.26 }; // Zellen bis "near" treiben die Bucht an
export const KN = 1.94384;                 // m/s -> kn (intern wird in Knoten gerechnet)

// Der Radarserver erlaubt fremden Webseiten nur den Abruf als Skript (JSONP)
function jsonp(dataset, query) {
  return new Promise((resolve, reject) => {
    const name = `icatmar_${Date.now()}_${Math.floor(Math.random() * 1e6)}`, script = document.createElement('script');
    const done = () => { delete window[name]; script.remove(); clearTimeout(timer); };
    const timer = setTimeout(() => { done(); reject(new Error('Radarserver antwortet nicht')); }, 40000);
    window[name] = (data) => { done(); resolve(data); };
    script.onerror = () => { done(); reject(new Error('Radarserver nicht erreichbar')); };
    script.src = `${ERDDAP}${dataset}.json?${query.replaceAll('[', '%5B').replaceAll(']', '%5D')}&.jsonp=${name}`;
    document.head.appendChild(script);
  });
}

// Letzte 24 Stunden: je Stunde die Zellen und daraus der mittlere Antrieb
export async function loadRadar() {
  const range = `[(last-86400):1:(last)][(0.0)][(${BOX.lat[0]}):1:(${BOX.lat[1]})][(${BOX.lon[0]}):1:(${BOX.lon[1]})]`;
  const { table } = await jsonp('HF_radar_L3B_recent', ['u', 'v', 'qcflag'].map((v) => v + range).join(','));
  const hours = new Map();
  for (const [time, , lat, lon, u, v, qc] of table.rows) {
    if (u == null || v == null || qc !== 1) continue;
    if (!hours.has(time)) hours.set(time, []);
    hours.get(time).push({ lat: +lat, lon: +lon, u: u * KN, v: v * KN });
  }
  return [...hours].sort().map(([time, cells]) => {
    const near = cells.filter((c) => c.lon <= BOX.near);
    if (near.length < 3) return null;
    const u = near.reduce((s, c) => s + c.u, 0) / near.length, v = near.reduce((s, c) => s + c.v, 0) / near.length;
    return { time: new Date(time), cells, speed: Math.hypot(u, v), dir: (Math.atan2(u, v) * 180 / Math.PI + 360) % 360 };
  }).filter(Boolean);
}

// Prognose. Normalfall: ICATMAR. Nur wenn deren Server nicht antwortet oder die Prognose abgelaufen ist, kommt
// ersatzweise das grobe Meeresmodell von Open-Meteo; die Liste traegt dann "fallback = true".
export async function loadForecast() {
  let own = null, problem = null;
  try { own = await loadOwn(); } catch (e) { problem = e; }
  if (own?.length && own.at(-1).time >= Date.now()) return own;
  try {
    return await loadCoarse();
  } catch (e) {
    console.warn(e);
    if (own) return own;            // abgelaufene Prognose; die Seiten sagen dann, bis wann sie reicht
    throw problem ?? e;
  }
}

// Ersatz: Open-Meteo (Meeresmodell mit rund 8 km Gitter), an einem Punkt vor der Bucht
async function loadCoarse() {
  const response = await fetch('https://marine-api.open-meteo.com/v1/marine?latitude=41.82&longitude=3.23&cell_selection=sea'
    + '&hourly=ocean_current_velocity,ocean_current_direction&wind_speed_unit=kn&timeformat=unixtime&past_days=1&forecast_days=5');
  if (!response.ok) throw new Error(`Ersatzmodell nicht erreichbar (HTTP ${response.status})`);
  const { hourly, hourly_units: units } = await response.json();
  if (units.ocean_current_velocity !== 'kn') throw new Error('Ersatzmodell liefert eine unerwartete Einheit');
  const list = hourly.time.map((t, i) => ({ time: new Date(t * 1000), speed: hourly.ocean_current_velocity[i], dir: hourly.ocean_current_direction[i], cells: null }))
    .filter((f) => f.speed != null && f.dir != null);
  if (!list.length) throw new Error('Ersatzmodell ohne Werte');
  return Object.assign(list, { fallback: true });
}

// Prognose des ICATMAR-Meeresmodells (ca. 1,3 km, stuendlich), gemittelt ueber dieselbe Zone wie das Radar
async function loadOwn() {
  const range = `[0:1:last][(0.0)][(${BOX.lat[0]}):1:(${BOX.lat[1]})][(${BOX.lon[0]}):1:(${BOX.near})]`;
  const { table } = await jsonp('sea_surface_forecast', ['UO', 'VO'].map((v) => v + range).join(','));
  const hours = new Map();
  for (const [time, , , , u, v] of table.rows) {
    if (u == null || v == null) continue;
    if (!hours.has(time)) hours.set(time, []);
    hours.get(time).push([u * KN, v * KN]);
  }
  return [...hours].sort().map(([time, cells]) => {
    const u = cells.reduce((s, c) => s + c[0], 0) / cells.length, v = cells.reduce((s, c) => s + c[1], 0) / cells.length;
    return { time: new Date(time), speed: Math.hypot(u, v), dir: (Math.atan2(u, v) * 180 / Math.PI + 360) % 360, cells: null };
  });
}
