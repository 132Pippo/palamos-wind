// Stroemungsprognose des DMI (Daenisches Meteorologisches Institut), Modell DKSS, frei ohne Anmeldung (CC BY 4.0)
const KN = 1.94384;          // m/s -> kn (intern wird in Knoten gerechnet)
const KEEP = 3600000;        // so lange wird ein Abruf wiederverwendet

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// Stuendliche Werte an einem Punkt [Laenge, Breite]. Der Server ist oft ausgelastet: mehrfach versuchen
export async function loadDmi(point, tries = 5) {
  const key = `dmi/${point.join(',')}`;
  let rows = null;
  try {
    const saved = JSON.parse(sessionStorage.getItem(key));
    if (saved && Date.now() - saved.at < KEEP) rows = saved.rows;
  } catch { /* ohne Zwischenspeicher */ }
  const url = 'https://opendataapi.dmi.dk/v1/forecastedr/collections/dkss_idw/position'
    + `?coords=${encodeURIComponent(`POINT(${point[0]} ${point[1]})`)}&crs=crs84&parameter-name=current-u,current-v&f=GeoJSON`;
  for (let i = 0; !rows && i < tries; i++) {
    try {
      const response = await fetch(url);
      if (response.ok) {
        rows = (await response.json()).features.map((f) => [f.properties.step, f.properties['current-u'], f.properties['current-v']]);
        try { sessionStorage.setItem(key, JSON.stringify({ at: Date.now(), rows })); } catch { /* ohne Zwischenspeicher */ }
        break;
      }
    } catch { /* Server voll oder Netz weg */ }
    if (i < tries - 1) await wait(4000 * (i + 1));
  }
  if (!rows) throw new Error('DMI-Server nicht erreichbar');
  return rows.filter(([, u, v]) => u != null && v != null).sort()
    .map(([time, u, v]) => ({ time: new Date(time), speed: Math.hypot(u, v) * KN, dir: (Math.atan2(u, v) * 180 / Math.PI + 360) % 360, cells: null }));
}
