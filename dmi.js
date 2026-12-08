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

// Das ganze Modellgitter eines Ausschnitts [West, Sued, Ost, Nord] in einem Abruf (rund 500 kB), stuendlich.
// Liefert wie loadDmi die Werte an der Bezugsstelle, dazu je Stunde "grid": { x0, dx, nx, y0, dy, ny, u, v } in m/s.
// Landpunkte bekommen den Mittelwert ihrer Wassernachbarn, damit am Ufer nichts abbricht.
export async function loadDmiGrid(box, point, tries = 5) {
  const key = `dmi-gitter/${box.join(',')}`;
  let cube = null;
  try {
    const saved = JSON.parse(sessionStorage.getItem(key));
    if (saved && Date.now() - saved.at < KEEP) cube = saved.cube;
  } catch { /* ohne Zwischenspeicher */ }
  const url = `https://opendataapi.dmi.dk/v1/forecastedr/collections/dkss_idw/cube?bbox=${box.join(',')}&crs=crs84&parameter-name=current-u,current-v&f=CoverageJSON`;
  for (let i = 0; !cube && i < tries; i++) {
    try {
      const response = await fetch(url);
      if (response.ok) {
        const json = await response.json();
        cube = { t: json.domain.axes.t.values, x: json.domain.axes.x, y: json.domain.axes.y, u: json.ranges['current-u'].values, v: json.ranges['current-v'].values };
        try { sessionStorage.setItem(key, JSON.stringify({ at: Date.now(), cube })); } catch { /* ohne Zwischenspeicher */ }
        break;
      }
    } catch { /* Server voll oder Netz weg */ }
    if (i < tries - 1) await wait(4000 * (i + 1));
  }
  if (!cube) throw new Error('DMI-Server nicht erreichbar');
  const nx = cube.x.num, ny = cube.y.num, x0 = cube.x.start, y0 = cube.y.start;
  const dx = (cube.x.stop - x0) / (nx - 1), dy = (cube.y.stop - y0) / (ny - 1);
  const fill = (values) => {
    let out = values;
    for (let round = 0; round < 3; round++) {
      const from = out;
      out = from.map((value, k) => {
        if (value != null) return value;
        const i = k % nx, j = Math.floor(k / nx);
        const near = [[1, 0], [-1, 0], [0, 1], [0, -1]]
          .filter(([a, b]) => i + a >= 0 && i + a < nx && j + b >= 0 && j + b < ny).map(([a, b]) => from[k + a + b * nx]).filter((n) => n != null);
        return near.length ? near.reduce((s, n) => s + n, 0) / near.length : null;
      });
    }
    return out;
  };
  return cube.t.map((time, n) => {
    const slice = (values) => fill(values.slice(n * nx * ny, (n + 1) * nx * ny));
    const grid = { x0, dx, nx, y0, dy, ny, u: slice(cube.u), v: slice(cube.v) };
    const here = gridAt(grid, point[0], point[1]);
    return here && { time: new Date(time), speed: here.speed, dir: here.dir, cells: null, grid };
  }).filter(Boolean);
}

// Wert zwischen den Gitterpunkten: Staerke in Knoten, Richtung wohin
export function gridAt(g, lon, lat) {
  const col = (lon - g.x0) / g.dx, row = (lat - g.y0) / g.dy;
  const i = Math.floor(col), j = Math.floor(row);
  let weight = 0, u = 0, v = 0;
  for (const [a, b] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
    const c = i + a, r = j + b;
    if (c < 0 || r < 0 || c >= g.nx || r >= g.ny || g.u[r * g.nx + c] == null) continue;
    const w = (a ? col - i : 1 - (col - i)) * (b ? row - j : 1 - (row - j)) + 1e-6;
    weight += w; u += w * g.u[r * g.nx + c]; v += w * g.v[r * g.nx + c];
  }
  return weight ? { speed: Math.hypot(u, v) / weight * KN, dir: (Math.atan2(u, v) * 180 / Math.PI + 360) % 360 } : null;
}
