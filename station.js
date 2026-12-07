// Messwerte einer Wetterstation, bis 7 Tage zurueck. Quellen: Meteotrentino (Torbole) und Deutscher
// Wetterdienst ueber Bright Sky (Warnemuende), beides offene Daten
const KN = 1.94384;
const COMPASS = ['N', 'NNO', 'NO', 'ONO', 'O', 'OSO', 'SO', 'SSO', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];
export const compass = (d) => COMPASS[Math.round(d / 22.5) % 16];

// station: { code, name }; hours bis 168. Liefert [{ time, speed, gust, dir }] in Knoten, alt nach neu
export async function loadStation(station, hours = 48) {
  if (station.provider === 'dwd') return loadDwd(station, hours);
  const url = `https://dati.meteotrentino.it/service.asmx/datiRealtimeUnaStazione?stazione=${station.code}&h=${hours}`;
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Station antwortet nicht (HTTP ${response.status})`);
  const { features } = await response.json();
  const number = (v) => (v === '' || v == null ? null : +v);
  return features.map(({ properties: p }) => {
    const speed = number(p['vvmed(m/s)']), gust = number(p['vvmax(m/s)']), dir = number(p['dvmed(gN)']);
    if (speed === null || dir === null) return null;
    return { time: new Date(`${p.datetime}:00`), speed: speed * KN, gust: gust === null ? null : gust * KN, dir };
  }).filter((r) => r && !Number.isNaN(+r.time)).sort((a, b) => a.time - b.time);
}

// DWD ueber Bright Sky: Stundenwerte (km/h), dazu der juengste 10-Minuten-Wert
async function loadDwd(station, hours) {
  const get = async (path) => {
    const response = await fetch(`https://api.brightsky.dev/${path}`);
    if (!response.ok) throw new Error(`Station antwortet nicht (HTTP ${response.status})`);
    return response.json();
  };
  const now = Date.now(), iso = (t) => new Date(t).toISOString().slice(0, 19);
  const [past, latest] = await Promise.all([
    get(`weather?dwd_station_id=${station.code}&date=${iso(now - hours * 3600000)}&last_date=${iso(now)}&tz=Etc/UTC`),
    get(`current_weather?dwd_station_id=${station.code}`).catch(() => null),
  ]);
  const row = (time, speed, dir, gust) => (speed == null || dir == null ? null
    : { time: new Date(time), speed: speed / 1.852, gust: gust == null ? null : gust / 1.852, dir });
  const rows = past.weather.map((w) => row(w.timestamp, w.wind_speed, w.wind_direction, w.wind_gust_speed));
  const w = latest?.weather;
  if (w) rows.push(row(w.timestamp, w.wind_speed_10, w.wind_direction_10, w.wind_gust_speed_10));
  return rows.filter((r) => r && r.time <= now).sort((a, b) => a.time - b.time);
}

const clockFor = (zone) => new Intl.DateTimeFormat('de-DE', { timeZone: zone, weekday: 'short', hour: '2-digit', minute: '2-digit' });

// Ein Satz zum letzten Wert; sagt deutlich, wenn er alt ist
export function stationLine(station, rows, zone) {
  const last = rows.at(-1);
  if (!last) return `Station ${station.name}: zurzeit keine Windwerte.`;
  const age = (Date.now() - last.time) / 3600000;
  return `Gemessen in ${station.name}, ${clockFor(zone).format(last.time)} Uhr${age > 2 ? ` (<b>vor ${Math.round(age)} Stunden</b>)` : ''}: `
    + `<b>${Math.round(last.speed)} kn aus ${compass(last.dir)} (${Math.round(last.dir)}°)</b>${last.gust === null ? '' : `, Böen ${Math.round(last.gust)}`}`;
}

// Verlauf: oben Wind (kraeftig) und Boeen (duenn) in Knoten, unten Richtung
export function stationChart(rows, zone) {
  if (rows.length < 2) return '';
  const W = 600, PAD = 30, SH = 110, GAP = 16, DH = 70;
  const t0 = +rows[0].time, t1 = +rows.at(-1).time;
  const x = (t) => PAD + (t - t0) / (t1 - t0) * (W - PAD - 4);
  const top = Math.max(10, Math.ceil(Math.max(...rows.map((r) => r.gust ?? r.speed)) / 10) * 10);
  const ys = (v) => 6 + (1 - v / top) * (SH - 6), yd = (d) => SH + GAP + d / 360 * DH;
  const line = (key) => rows.filter((r) => r[key] !== null).map((r, i) => `${i ? 'L' : 'M'}${x(+r.time).toFixed(1)} ${ys(r[key]).toFixed(1)}`).join('');
  let svg = '';
  const grid = (y, text) => `<line x1="${PAD}" x2="${W - 4}" y1="${y}" y2="${y}" stroke="#16232e22"/><text x="${PAD - 4}" y="${y + 4}" text-anchor="end" font-size="11" fill="#5a6a78">${text}</text>`;
  for (const v of [0, top / 2, top]) svg += grid(ys(v), v);
  ['N', 'O', 'S', 'W', 'N'].forEach((n, k) => { svg += grid(yd(k * 90), n); });
  const hour = new Intl.DateTimeFormat('de-DE', { timeZone: zone, hour: 'numeric', hourCycle: 'h23' });
  const day = new Intl.DateTimeFormat('de-DE', { timeZone: zone, weekday: 'short' });
  for (let t = Math.ceil(t0 / 3600000) * 3600000; t < t1; t += 3600000) {
    if (parseInt(hour.format(t), 10) !== 0) continue;
    svg += `<line x1="${x(t)}" x2="${x(t)}" y1="6" y2="${SH + GAP + DH}" stroke="#16232e44" stroke-dasharray="3 3"/><text x="${x(t) + 3}" y="${SH + 12}" font-size="11" fill="#5a6a78">${day.format(t)}</text>`;
  }
  svg += `<path d="${line('gust')}" fill="none" stroke="#2a78d6" stroke-width="1" opacity=".45"/><path d="${line('speed')}" fill="none" stroke="#2a78d6" stroke-width="2"/>`;
  svg += rows.map((r) => `<circle cx="${x(+r.time).toFixed(1)}" cy="${yd(r.dir).toFixed(1)}" r="1.3" fill="#2a78d6"/>`).join('');
  return `<svg viewBox="0 0 ${W} ${SH + GAP + DH + 6}" style="width:100%;max-width:700px;height:auto;display:block">${svg}</svg>`;
}
