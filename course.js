// Regattabahn: Laenge aus Sollzeit und Wind, Ausrichtung am Wind, mit der Maus verschiebbar.
// Bahnen nach World Sailing RMM: Dreieck 45/90/45 mit Ziel in Luv (TW), Up-and-down mit Ziel in Luv (W)
// oder Lee (L), Trapez fuer innere (I) und aeussere Schleife (O), gleich lang. Bezugspunkt = Mitte des Leetors.
import * as THREE from 'three';

const NM = 1852;
const OFFSET = 0.05 * NM;           // Start unter dem Leetor, Ziel ueber Tonne 1
const REACH_FINISH = 0.15 * NM;     // Trapez: vom Tor 3 zum Ziel
const FINISH_WIDTH = 60;
// Kleinere Unterschiede zwischen den Seiten gelten als "gleich": das koennen die Modelle nicht aufloesen
const SAME = { wind: 0.5, turn: 3, flow: 3 };     // kn, Grad, m/min
const TACK = 45;                    // halber Wendewinkel (Wendewinkel 90 Grad)
const $ = (id) => document.getElementById(id);
const COMPASS = ['N', 'NNO', 'NO', 'ONO', 'O', 'OSO', 'SO', 'SSO', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];
const norm = (d) => ((d % 360) + 360) % 360;
const diff = (a, b) => norm(a - b + 180) - 180;          // a gegenueber b, positiv = rechts (Uhrzeigersinn)
const deg = (d) => `${String(Math.round(norm(d)) % 360).padStart(3, '0')}°`;
const metres = (m) => `${Math.round(m / 10) * 10} m`;
const num = (v, n = 1) => v.toFixed(n).replace('.', ',');
const signed = (v, n = 0) => { const r = +v.toFixed(n); return `${r > 0 ? '+' : r < 0 ? '−' : '±'}${num(Math.abs(r), n)}`; };

// Segelzeiten je Seemeile bei beliebiger Windstaerke, zwischen den Tabellenwerten gemittelt
function speedsAt(bands, wind) {
  if (wind <= bands[0].wind) return bands[0];
  for (let i = 1; i < bands.length; i++) {
    const a = bands[i - 1], b = bands[i];
    if (wind <= b.wind) {
      const f = (wind - a.wind) / (b.wind - a.wind);
      return { beat: a.beat + f * (b.beat - a.beat), run: a.run + f * (b.run - a.run), reach: a.reach + f * (b.reach - a.reach) };
    }
  }
  return bands.at(-1);
}
const bandFor = (bands, wind) => (wind < 8 ? bands[0] : wind < 12 ? bands[1] : wind < 15 ? bands[2] : bands[3]);

// Punkte: S Start, 1, 2, G Leetor (Mitte), H Tor 3 des Trapezes, F Ziel. Die Zahl hinter dem Namen = Kreuzen.
function sequence(type, n) {
  const loop = (a, b, times) => Array(times).fill([a, b]).flat();
  if (type === 'T') return ['S', '1', '2', 'G', ...(n >= 3 ? ['1', 'G'] : []), ...(n >= 4 ? ['1', '2', 'G'] : []), 'F'];
  if (type === 'W') return ['S', ...loop('1', 'G', n - 1), 'F'];
  if (type === 'L') return ['S', '1', ...loop('G', '1', n - 1), 'F'];
  if (type === 'I') return ['S', '1', ...loop('G', '1', n - 1), '2', 'H', 'F'];
  return ['S', '1', '2', ...loop('H', '2', n - 1), 'H', 'F'];          // O
}
const pairs = (list) => list.slice(1).map((to, i) => [list[i], to]);
const KIND = { S1: 'beat', G1: 'beat', GF: 'beat', H2: 'beat', '1G': 'run', '1F': 'run', '2H': 'run', 12: 'reach', '2G': 'reach', HF: 'reach' };
// Sollaenge eines Schenkels in Seemeilen = k * Kreuzlaenge + fest
function legSize(code, type) {
  if (code === '12') return type === 'T' ? [Math.SQRT1_2, 0] : [2 / 3, 0];
  if (code === '2G') return [Math.SQRT1_2, 0];
  if (code === 'HF') return [0, REACH_FINISH / NM];
  return [1, ['S1', 'GF', '1F'].includes(code) ? OFFSET / NM : 0];
}
// Sollzeit = fest (Start- und Zielstueck) + Faktor * Kreuzlaenge  ->  nach der Kreuzlaenge aufloesen
export function beatLength(band, type, n, target) {
  let fixed = 0, perNm = 0;
  for (const [a, b] of pairs(sequence(type, n))) {
    const speed = band[KIND[a + b]], [k, c] = legSize(a + b, type);
    perNm += speed * k;
    fixed += speed * c;
  }
  return (target - fixed) / perNm;                      // in Seemeilen
}
// Bahnfolge wie in der Segelanweisung
function orderText(type, list) {
  return list.map((p, i) => {
    if (p === 'S') return 'Start';
    if (p === 'F') return 'Ziel';
    if (p === 'G') return type !== 'T' ? '4s/4p' : list[i - 1] === '2' ? '3s' : '3s/3p';
    if (p === 'H') return list[i + 1] === 'F' ? '3p' : '3s/3p';
    return p;
  }).join(' – ');
}

export async function initCourse({ scene, camera, dom, controls, meta, z, site, getWind, getCurrent }) {
  const classes = await (await fetch('data/classes.json')).json();
  const { width: W, height: H, res, corners: { nw, ne, sw } } = meta;
  const sizeX = (W - 1) * res, sizeY = (H - 1) * res;
  const depthAt = (x, y) => {
    const col = Math.round(x / res + (W - 1) / 2), row = Math.round((H - 1) / 2 - y / res);
    return col < 0 || row < 0 || col >= W || row >= H ? null : -z[row * W + col];
  };
  const isWater = (x, y) => { const d = depthAt(x, y); return d !== null && d > 0.5; };
  const lonLat = (x, y) => [nw[0] + (x / sizeX + 0.5) * (ne[0] - nw[0]), nw[1] - (0.5 - y / sizeY) * (nw[1] - sw[1])];

  // Anfangsort: der Wasserpunkt mit dem groessten Abstand zum Land
  function openWater() {
    let best = { x: 0, y: 0, d: -1 };
    for (let y = -sizeY / 2 + 600; y < sizeY / 2 - 600; y += 250) {
      for (let x = -sizeX / 2 + 600; x < sizeX / 2 - 600; x += 250) {
        if (!isWater(x, y)) continue;
        let d = 2000;
        for (let a = 0; a < 360; a += 30) {
          for (let r = 100; r < d; r += 100) {
            if (!isWater(x + Math.sin(a * Math.PI / 180) * r, y + Math.cos(a * Math.PI / 180) * r)) { d = r; break; }
          }
        }
        if (d > best.d) best = { x, y, d };
      }
    }
    return best;
  }
  let ref = null, course = null, active = false, placed = false;

  // ---------------------------------------------------------------- Wind
  // Der Wind der Bahn ist immer der Wind der Karte (Vorhersage, mit Gelaende oder Testfall)
  function windSource() {
    const wind = getWind();
    if (!wind?.ready()) return null;
    return { at: (x, y) => wind.at(x, y), label: wind.label() };
  }
  const average = (list) => {
    const ok = list.filter(Boolean);
    if (!ok.length) return null;
    let s = 0, e = 0, n = 0;
    for (const w of ok) { s += w.speed; e += Math.sin(w.dir * Math.PI / 180); n += Math.cos(w.dir * Math.PI / 180); }
    return { speed: s / ok.length, dir: norm(Math.atan2(e, n) * 180 / Math.PI) };
  };

  // ---------------------------------------------------------------- Geometrie
  const move = (p, bearing, dist) => ({ x: p.x + Math.sin(bearing * Math.PI / 180) * dist, y: p.y + Math.cos(bearing * Math.PI / 180) * dist });
  function layout() {
    const source = windSource();
    if (!source) return null;
    const cls = classes[$('rClass').value], beats = +$('rBeats').value, target = +$('rTarget').value || cls.target_min;
    const type = $('rType').value === 'UD' ? $('rFinish').value : $('rType').value;
    // Achse und Stärke aus dem Wind im Bahngebiet (zwei Durchgaenge, da die Laenge vom Wind abhaengt)
    let wind = source.at(ref.x, ref.y), length = 0, axis = 0, band = null;
    if (!wind) return null;
    for (let pass = 0; pass < 2; pass++) {
      band = bandFor(cls.bands, wind.speed);
      length = beatLength(band, type, beats, target) * NM;
      axis = $('rAxisAuto').checked || $('rAxis').value === '' ? wind.dir : norm(+$('rAxis').value);
      wind = average([0.1, 0.35, 0.6, 0.85].map((f) => source.at(...Object.values(move(ref, axis, f * length))))) ?? wind;
    }
    if ($('rAxisAuto').checked) { axis = Math.round(wind.dir); $('rAxis').value = axis; }
    const left = axis - 90, boats = Math.max(2, +$('rBoats').value || 20);
    const line = Math.round(boats * cls.length_m * (+$('rLine').value || 1.25));
    const mark1 = move(ref, axis, length);
    const trapezoid = type === 'O';        // steht fuer beide Schleifen: gleiche Tonnen, gleiche Laenge
    // Trapez: Schenkel 1-2 ist 2/3 der Kreuz, Innenwinkel an Tonne 1 je nach Klasse (ohne Spinnaker 70 Grad)
    const mark2 = type === 'T' ? move(move(ref, axis, length / 2), left, length / 2)
      : trapezoid ? move(mark1, axis + 180 + (cls.trapez_angle ?? 70), 2 / 3 * length) : null;
    const gate3 = trapezoid ? move(mark2, axis + 180, length) : null;
    const reach = axis + 180 - (cls.trapez_angle ?? 70);                  // Zielschenkel des Trapezes
    const start = move(ref, axis + 180, OFFSET);
    const pin = move(start, left, line / 2), boat = move(start, left + 180, line / 2);
    const finish = type === 'L' ? start : trapezoid ? move(gate3, reach, REACH_FINISH) : move(mark1, axis, OFFSET);
    const across = trapezoid ? reach - 90 : left;
    const finishA = type === 'L' ? pin : move(finish, across, FINISH_WIDTH / 2);
    const finishB = type === 'L' ? boat : move(finish, across + 180, FINISH_WIDTH / 2);
    const gate = (p) => [move(p, left, 4 * cls.length_m), move(p, left + 180, 4 * cls.length_m)];
    const [gateS, gateP] = gate(ref);
    const [gate3S, gate3P] = gate3 ? gate(gate3) : [null, null];
    const at = { S: start, 1: mark1, 2: mark2, G: ref, H: gate3, F: finish };
    const list = sequence(type, beats);
    const names = { S: 'Start', 1: '1', 2: '2', G: type === 'T' ? '3' : '4', H: '3', F: 'Ziel' };
    // gezeichnete Schenkel, jeder einmal
    const path = [['Kreuz', start, mark1]];
    if (mark2) path.push(['Schenkel 1–2', mark1, mark2]);
    if (type === 'T') path.push(['Schenkel 2–3', mark2, ref]);
    if (trapezoid) path.push(['Schenkel 2–3', mark2, gate3], ['Zielschenkel', gate3, finish]);
    // Mitte und Groesse der ganzen Bahn, fuer Kamera und Platzsuche
    const points = [start, mark1, pin, boat, finishA, finishB, ...(mark2 ? [mark2] : []), ...(gate3 ? [gate3] : [])];
    const sin = Math.sin(axis * Math.PI / 180), cos = Math.cos(axis * Math.PI / 180);
    const u = points.map((p) => (p.x - ref.x) * cos - (p.y - ref.y) * sin), v = points.map((p) => (p.x - ref.x) * sin + (p.y - ref.y) * cos);
    const mid = (a) => (Math.min(...a) + Math.max(...a)) / 2, span = (a) => Math.max(...a) - Math.min(...a);
    const center = move(move(ref, axis, mid(v)), axis + 90, mid(u));
    // Kreuzen mit eigenem Spielfeld: beim Trapez auch die von Tor 3 nach Tonne 2 (aeussere Schleife)
    const upwind = [{ name: trapezoid ? 'Kreuz zu Tonne 1' : 'Erste Kreuz', from: ref, gates: [gateS, gateP], mark: mark1 }];
    if (trapezoid) upwind.push({ name: 'Kreuz zu Tonne 2', from: gate3, gates: [gate3S, gate3P], mark: mark2 });
    return {
      upwind, cls, beats, target, band, length, axis, wind, source, line, mark1, mark2, gate3, ref, type, trapezoid,
      signal: trapezoid ? `I${beats}/O${beats}` : `${type === 'T' ? 'TW' : type}${beats}`, at, list, names, path, center, size: Math.max(span(u), span(v)),
      start, finish, pin, boat, finishA, finishB, gateS, gateP, gate3S, gate3P,
    };
  }

  // ---------------------------------------------------------------- Wassertiefe auf der Bahn (nur Seen mit Vermessung)
  const SHALLOW = 1;                                   // darunter wird gewarnt (m)
  // Tiefe in m; null an Land, ausserhalb oder wo nicht vermessen ist (dort steht genau -1)
  const surveyed = (p) => {
    const d = depthAt(p.x, p.y);
    return !meta.depthOffset || d === null || d <= 0.5 || Math.abs(d - 1) < 0.004 ? null : d - meta.depthOffset;
  };
  const floor1 = (d) => num(Math.floor(d * 10) / 10);  // abgerundet: 0,96 m soll nicht als "1,0 m" erscheinen
  // Mittel und flachste Stelle ueber das Spielfeld (die Rasterfelder aus sailable) und die gezeichneten Schenkel und Linien
  function depthFacts(c) {
    if (!meta.depthOffset) return null;
    const values = [], shallow = [];
    for (const field of c.fields) {
      for (const { mid, corners } of field?.water?.cells ?? []) {
        const d = surveyed(mid);
        if (d === null) continue;
        values.push(d);
        if (d < SHALLOW) shallow.push(...corners);
      }
    }
    const lines = [...c.path, ['Startlinie', c.pin, c.boat], ...(c.type !== 'L' ? [['Ziellinie', c.finishA, c.finishB]] : [])]
      .map(([name, a, b]) => ({ name, min: Math.min(...samples(a, b, 60).map((p) => surveyed(p) ?? Infinity)) }));
    const all = values.length ? values : lines.map((l) => l.min).filter(Number.isFinite);
    if (!all.length) return null;
    return { mean: all.reduce((s, d) => s + d, 0) / all.length, min: Math.min(...all, ...lines.map((l) => l.min)),
      share: values.length ? values.filter((d) => d < SHALLOW).length / values.length : 0, lines: lines.filter((l) => l.min < SHALLOW), shallow };
  }
  // ---------------------------------------------------------------- Leylines
  // Spur eines Bootes am Wind: side -1 = Steuerbordbug, +1 = Backbordbug. Jeder Schritt nimmt Wind und
  // Stroemung am jeweiligen Ort. sense -1 rechnet von der Tonne zurueck.
  function track(c, from, side, sense, { windAt = c.source.at, flowing = true } = {}) {
    const points = [{ ...from, t: 0 }], step = c.length / 40;
    const current = flowing ? getCurrent() : null;
    let p = points[0];
    for (let i = 0; i < 70; i++) {
      const wind = windAt(p.x, p.y) ?? c.wind;
      const heading = (wind.dir + side * TACK) * Math.PI / 180;
      const speed = NM / speedsAt(c.cls.bands, wind.speed).beat / Math.cos(TACK * Math.PI / 180);  // m/min durchs Wasser
      const flow = current?.at(p.x, p.y);
      const vx = speed * Math.sin(heading) + (flow ? flow.speed * Math.sin(flow.dir * Math.PI / 180) : 0);
      const vy = speed * Math.cos(heading) + (flow ? flow.speed * Math.cos(flow.dir * Math.PI / 180) : 0);
      const scale = sense * step / Math.max(1, Math.hypot(vx, vy));
      p = { x: p.x + vx * scale, y: p.y + vy * scale, t: p.t + Math.abs(scale) };      // t in Minuten
      points.push(p);
    }
    return points;
  }
  // erster Schnittpunkt zweier Linienzuege, beide dort abgeschnitten
  function meet(a, b) {
    for (let i = 1; i < a.length; i++) {
      for (let j = 1; j < b.length; j++) {
        const p = a[i - 1], r = { x: a[i].x - p.x, y: a[i].y - p.y }, q = b[j - 1], s = { x: b[j].x - q.x, y: b[j].y - q.y };
        const d = r.x * s.y - r.y * s.x;
        if (!d) continue;
        const t = ((q.x - p.x) * s.y - (q.y - p.y) * s.x) / d, u = ((q.x - p.x) * r.y - (q.y - p.y) * r.x) / d;
        if (t < 0 || t > 1 || u < 0 || u > 1) continue;
        const corner = { x: p.x + t * r.x, y: p.y + t * r.y };
        const lower = a[i - 1].t + t * (a[i].t - a[i - 1].t), upper = b[j - 1].t + u * (b[j].t - b[j - 1].t);
        return { corner, minutes: lower + upper, lower: [...a.slice(0, i), corner], upper: [...b.slice(0, j), corner] };
      }
    }
    return null;
  }
  function playingField(c, beat, options) {
    const { gates, mark } = beat;                        // erstes Tor liegt links (Blick nach Luv), zweites rechts
    const left = meet(track(c, gates[0], -1, 1, options), track(c, mark, 1, -1, options));
    const right = meet(track(c, gates[1], 1, 1, options), track(c, mark, -1, -1, options));
    if (!left || !right) return null;
    const offset = (p) => (p.x - beat.from.x) * Math.cos(c.axis * Math.PI / 180) - (p.y - beat.from.y) * Math.sin(c.axis * Math.PI / 180);
    const dry = (side) => [...side.lower, ...side.upper].some((p) => !isWater(p.x, p.y));
    return {
      left, right,
      width: { left: Math.max(0, -offset(left.corner)), right: Math.max(0, offset(right.corner)) },
      land: { left: dry(left), right: dry(right) },
    };
  }

  // Risikozonen: Winkel zwischen dem eigenen Kurs am Wind und der Peilung zur Luvtonne = 45 Grad + Abweichung
  // der Peilung vom Wind. Die Grenzen sind daher Geraden durch die Tonne. Die Windlinie durch die Tonne ist der
  // Switchpoint; zwischen ihr und der Bahnachse liegt bei schraeger Bahn das Streckbugdreieck.
  const ZONES = [
    { color: '#35c13f', name: 'gering', text: 'Tonne 45–60° zum Kurs' },
    { color: '#ff9a0a', name: 'mittel', text: '60–75°' },
    { color: '#e8231d', name: 'hoch', text: 'über 75° bis zur Leyline' },
    { color: '#26303a', name: 'Streckbug', text: 'dieser Bug zeigt noch unter 45° an der Tonne vorbei' },
  ];
  const offWind = (c, p, mark) => diff(bearing(p, mark), c.wind.dir);       // + = Tonne rechts vom Wind
  function zoneAt(c, beat, p) {
    const off = offWind(c, p, beat.mark);
    const u = (p.x - beat.from.x) * Math.cos(c.axis * Math.PI / 180) - (p.y - beat.from.y) * Math.sin(c.axis * Math.PI / 180);
    if (Math.abs(diff(c.axis, c.wind.dir)) >= 3 && (u > 0) !== (off < 0)) return 3;
    return Math.abs(off) < 15 ? 0 : Math.abs(off) < 30 ? 1 : 2;
  }

  // Befahrbarer Teil des Spielfelds: Wasser zwischen den Leylines, das von der Bahnachse aus erreichbar ist.
  // Auf schmalen Seen begrenzt das Ufer statt der Leyline. Raster in Bahnkoordinaten (u quer, v nach Luv).
  function sailable(c, beat, field) {
    const { from } = beat;
    const { left, right } = field;
    const outline = [...left.lower, ...[...left.upper].reverse(), ...right.upper, ...[...right.lower].reverse()];
    const sin = Math.sin(c.axis * Math.PI / 180), cos = Math.cos(c.axis * Math.PI / 180);
    const turned = outline.map((p) => ({ u: (p.x - from.x) * cos - (p.y - from.y) * sin, v: (p.x - from.x) * sin + (p.y - from.y) * cos }));
    const world = (u, v) => ({ x: from.x + u * cos + v * sin, y: from.y - u * sin + v * cos });
    const step = Math.max(5, c.length / 160);
    const min = (k) => Math.min(...turned.map((p) => p[k])), max = (k) => Math.max(...turned.map((p) => p[k]));
    const i0 = Math.floor(min('u') / step), j0 = Math.floor(min('v') / step);
    const cols = Math.ceil(max('u') / step) - i0 + 1, rows = Math.ceil(max('v') / step) - j0 + 1;
    const cell = new Uint8Array(cols * rows);          // 0 ausserhalb, 1 Wasser, 2 Land, 3 erreichbares Wasser
    for (let j = 0; j < rows; j++) {
      const v = (j + j0) * step, cuts = [];
      turned.forEach((a, k) => {
        const b = turned[(k + 1) % turned.length];
        if ((a.v > v) !== (b.v > v)) cuts.push(a.u + (v - a.v) / (b.v - a.v) * (b.u - a.u));
      });
      cuts.sort((a, b) => a - b);
      for (let k = 1; k < cuts.length; k += 2) {
        for (let i = Math.ceil(cuts[k - 1] / step); i <= Math.floor(cuts[k] / step); i++) {
          const p = world(i * step, v);
          cell[j * cols + i - i0] = isWater(p.x, p.y) ? 1 : 2;
        }
      }
    }
    const open = [];
    for (let j = 0; j < rows; j++) open.push(j * cols - i0);                  // Zellen auf der Bahnachse
    while (open.length) {
      const k = open.pop();
      if (cell[k] !== 1) continue;
      cell[k] = 3;
      if (k % cols > 0) open.push(k - 1);
      if (k % cols < cols - 1) open.push(k + 1);
      open.push(k - cols, k + cols);
    }
    // Schmalste Stelle bis zum Ufer, je Seite, im mittleren Teil der Kreuz
    const bank = { left: null, right: null };
    for (let j = 0; j < rows; j++) {
      const v = (j + j0) * step;
      if (v < 0.15 * c.length || v > 0.85 * c.length || cell[j * cols - i0] !== 3) continue;
      for (const [name, sign] of [['left', -1], ['right', 1]]) {
        let i = 0;
        while (cell[j * cols - i0 + sign * (i + 1)] === 3) i++;
        if (cell[j * cols - i0 + sign * (i + 1)] === 2) bank[name] = Math.min(bank[name] ?? Infinity, (i + 0.5) * step);
      }
    }
    const near = (p) => {
      const i = Math.round(((p.x - from.x) * cos - (p.y - from.y) * sin) / step) - i0;
      const j = Math.round(((p.x - from.x) * sin + (p.y - from.y) * cos) / step) - j0;
      return [-1, 0, 1].some((a) => [-1, 0, 1].some((b) => cell[(j + b) * cols + i + a] === 3));
    };
    const zones = ZONES.map(() => []);                   // je Zone: pro zusammenhaengendem Zeilenabschnitt ein Rechteck
    const zone = (i, j) => (cell[j * cols + i] === 3 ? zoneAt(c, beat, world((i + i0) * step, (j + j0) * step)) : -1);
    for (let j = 0; j < rows; j++) {
      for (let i = 0; i < cols; i++) {
        const kind = zone(i, j);
        if (kind < 0) continue;
        let end = i;
        while (end + 1 < cols && zone(end + 1, j) === kind) end++;
        const u0 = (i + i0 - 0.5) * step, u1 = (end + i0 + 0.5) * step, v0 = (j + j0 - 0.5) * step, v1 = v0 + step;
        for (const [u, v] of [[u0, v0], [u1, v0], [u1, v1], [u0, v0], [u1, v1], [u0, v1]]) {
          const p = world(u, v);
          zones[kind].push(p.x, p.y, 0);
        }
        i = end;
      }
    }
    // einzelne befahrbare Rasterfelder mit Mitte und Umriss, fuer die Wassertiefe
    const cells = [];
    for (let j = 0; j < rows; j++) {
      for (let i = 0; i < cols; i++) {
        if (cell[j * cols + i] !== 3) continue;
        const u = (i + i0) * step, v = (j + j0) * step, h = step / 2;
        cells.push({ mid: world(u, v), corners: [[-h, -h], [h, -h], [h, h], [-h, -h], [h, h], [-h, h]].flatMap(([a, b]) => { const p = world(u + a, v + b); return [p.x, p.y, 0]; }) });
      }
    }
    return { bank, near, zones, cells };
  }

  // ---------------------------------------------------------------- Zeichnen
  const group = new THREE.Group();
  group.visible = false;
  scene.add(group);
  const flat = (color, opacity = 1) => new THREE.MeshBasicMaterial({ color, depthTest: false, transparent: true, opacity, side: THREE.DoubleSide });
  const yellow = flat('#ffd60a'), area = flat('#ffd60a', 0.13), shallowPaint = flat('#e63946', 0.5);
  // je Kreuz eine Farbe: Linien und Flaeche
  const FIELDS = [[yellow, area], [flat('#ff8fd8'), flat('#ff8fd8', 0.16)]];
  const dark = flat('#101820', 0.9), white = flat('#ffffff'), orange = flat('#ff9f1c'), red = flat('#e63946'), green = flat('#2a9d8f');
  function ribbon(a, b, width, material, order) {
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(len, width), material);
    mesh.position.set((a.x + b.x) / 2, (a.y + b.y) / 2, 25);
    mesh.rotation.z = Math.atan2(b.y - a.y, b.x - a.x);
    mesh.renderOrder = order;
    group.add(mesh);
  }
  const tinted = ZONES.map((z) => flat(z.color, 0.68));
  const dashed = flat('#ffffff');
  function patchOf(corners, material) {
    const shape = new THREE.BufferGeometry();
    shape.setAttribute('position', new THREE.Float32BufferAttribute(corners, 3));
    const mesh = new THREE.Mesh(shape, material);
    mesh.position.z = 23;
    mesh.renderOrder = 15;
    group.add(mesh);
  }
  // Switchpoint: gestrichelt von der Tonne mit dem Wind bis ans Ende des Feldes
  function switchLine(c, beat, water) {
    if (Math.abs(diff(c.axis, c.wind.dir)) < 3) return;
    for (let d = 30; d < 1.5 * c.length; d += 50) {
      const a = move(beat.mark, c.wind.dir + 180, d), b = move(beat.mark, c.wind.dir + 180, d + 28);
      if (!water.near(b)) { if (d > c.length / 3) return; continue; }
      ribbon(a, b, 9, dashed, 17);
    }
  }
  function drawField(field, [stroke, surface]) {
    if (!field) return;
    const { left, right, water } = field;
    if ($('rZones').checked) water.zones.forEach((corners, i) => patchOf(corners, tinted[i]));
    else patchOf(water.zones.flat(), surface);
    for (const line of [left.lower, left.upper, right.lower, right.upper]) {
      for (let i = 1; i < line.length; i++) {
        if (!water.near({ x: (line[i - 1].x + line[i].x) / 2, y: (line[i - 1].y + line[i].y) / 2 })) continue;
        ribbon(line[i - 1], line[i], 16, dark, 16);
        ribbon(line[i - 1], line[i], 8, stroke, 17);
      }
    }
  }
  // side: Himmelsrichtung, in die das Schild vom Punkt weggerueckt wird
  function dot(p, material, radius, text, side = 0) {
    const mesh = new THREE.Mesh(new THREE.CircleGeometry(radius, 24), material);
    mesh.position.set(p.x, p.y, 27);
    mesh.renderOrder = 22;
    const edge = new THREE.Mesh(new THREE.CircleGeometry(radius * 1.35, 24), dark);
    edge.position.set(p.x, p.y, 26);
    edge.renderOrder = 21;
    group.add(edge, mesh);
    if (!text) return;
    const canvas = document.createElement('canvas');
    canvas.width = 160; canvas.height = 52;
    const g = canvas.getContext('2d');
    g.fillStyle = 'rgba(16,24,32,.9)'; g.beginPath(); g.roundRect(2, 2, 156, 48, 10); g.fill();
    g.fillStyle = '#fff'; g.font = '600 28px system-ui'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(text, 80, 27);
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    const label = new THREE.Sprite(new THREE.SpriteMaterial({ map: texture, depthTest: false, sizeAttenuation: false }));
    label.scale.set(0.062, 0.02, 1);
    label.center.set(0.5 - 0.8 * Math.sin(side * Math.PI / 180), 0.5 - 1.15 * Math.cos(side * Math.PI / 180));
    label.position.set(p.x, p.y, 28);
    label.renderOrder = 23;
    group.add(label);
  }
  let drawnAt = null;                           // Bezugspunkt, an dem die Zeichnung zuletzt gebaut wurde
  function draw() {
    group.position.set(0, 0, 0);
    drawnAt = ref && { ...ref };
    for (const child of [...group.children]) {
      if (child.isSprite) { child.material.map.dispose(); child.material.dispose(); }   // die Sprite-Geometrie ist geteilt
      else child.geometry.dispose();
      group.remove(child);
    }
    if (!course) return;
    const c = course;
    c.fields = c.upwind.map((beat) => playingField(c, beat));        // auch fuer die Segelhinweise gebraucht
    c.fields.forEach((field, i) => {
      if (!field) return;
      field.water = sailable(c, c.upwind[i], field);
      if ($('rLay').checked || $('rZones').checked) drawField(field, FIELDS[i]);
      if ($('rZones').checked) switchLine(c, c.upwind[i], field.water);
    });
    c.depth = depthFacts(c);
    if (c.depth?.shallow.length) patchOf(c.depth.shallow, shallowPaint);   // flache Stellen im Spielfeld rot
    for (const [, a, b] of c.path) { ribbon(a, b, 22, dark, 18); ribbon(a, b, 10, white, 19); }
    ribbon(c.pin, c.boat, 22, dark, 18); ribbon(c.pin, c.boat, 10, green, 19);
    if (c.type !== 'L') { ribbon(c.finishA, c.finishB, 22, dark, 18); ribbon(c.finishA, c.finishB, 10, red, 19); }
    const left = c.axis - 90, right = c.axis + 90;
    dot(c.mark1, orange, 28, '1', right);
    if (c.mark2) dot(c.mark2, orange, 28, '2', left);
    dot(c.gateS, orange, 18, c.type === 'T' ? '3s/3p' : '4s/4p', c.axis - 60); dot(c.gateP, orange, 18);
    if (c.gate3) { dot(c.gate3S, orange, 18, '3s/3p', c.axis - 120); dot(c.gate3P, orange, 18); }
    dot(c.pin, green, 18, c.type === 'L' ? 'Pin / Ziel' : 'Pin', left); dot(c.boat, green, 18, 'Startschiff', right);
    if (c.type !== 'L') dot(c.finish, red, 16, 'Ziel', c.trapezoid ? right : c.axis);
    dot(c.ref, white, 22);
  }

  // ---------------------------------------------------------------- Segelhinweise
  // Wind, Anheber und Strom, gemittelt entlang eines Wegs ueber die linke oder rechte Ecke
  function routeFacts(c, route, name) {
    const first = name === 'left' ? -1 : 1;           // erster Schlag: links Steuerbordbug, rechts Backbordbug
    let speed = 0, lift = 0, flow = 0, n = 0, flows = 0;
    for (const [points, side] of [[route.lower, first], [route.upper, -first]]) {
      for (const q of points) {
        const wind = c.source.at(q.x, q.y);
        if (!wind) continue;
        speed += wind.speed;
        lift += -side * diff(wind.dir, c.wind.dir);   // + = Anheber, - = Abfaller
        n++;
        const v = getCurrent()?.at(q.x, q.y);
        if (v) { flow += v.speed * Math.cos((v.dir - c.wind.dir) * Math.PI / 180); flows++; }
      }
    }
    return n ? { speed: speed / n, lift: lift / n, flow: flows ? flow / flows : null } : null;
  }

  // Zeitunterschied zerlegen: jede Ursache einzeln rechnen, die anderen gleich halten.
  // Sekunden: + = Vorteil rechts. Ursachen unter den Grenzen in SAME zaehlen nicht.
  function reasons(c, beat, field) {
    const left = routeFacts(c, field.left, 'left'), right = routeFacts(c, field.right, 'right');
    if (!left || !right) return [];
    const only = (windAt, flowing) => {
      const f = playingField(c, beat, { windAt, flowing });
      return f ? (f.left.minutes - f.right.minutes) * 60 : 0;
    };
    const local = (x, y) => c.source.at(x, y) ?? c.wind;
    const lifted = (v) => (Math.abs(v) < 0.1 ? 'ohne Dreher' : `${num(Math.abs(v))}° ${v > 0 ? 'angehoben' : 'abgefallen'}`);
    const rows = [
      { title: 'Winddruck', counts: Math.abs(left.speed - right.speed) >= SAME.wind,
        seconds: only((x, y) => ({ speed: local(x, y).speed, dir: c.wind.dir }), false),
        text: `links ${num(left.speed)} kn, rechts ${num(right.speed)} kn` },
      { title: 'Dreher', counts: Math.abs(left.lift - right.lift) >= SAME.turn,
        seconds: only((x, y) => ({ speed: c.wind.speed, dir: local(x, y).dir }), false),
        text: `links im Mittel ${lifted(left.lift)}, rechts ${lifted(right.lift)}` },
    ];
    if (left.flow !== null && right.flow !== null) {
      rows.push({ title: 'Strom', counts: Math.abs(left.flow - right.flow) >= SAME.flow, seconds: only(() => c.wind, true),
        text: `nach Luv (+ hilft, − bremst): links ${signed(left.flow)}, rechts ${signed(right.flow)} m/min` });
    }
    return rows;
  }

  // Empfohlen wird nur, was groesser ist als das, was die Modelle ohnehin nicht aufloesen
  function tips(c, bias) {
    const out = [], side = (s) => (s === 'left' ? 'links' : 'rechts');
    const metresOnLine = Math.round(c.line * Math.sin(Math.abs(bias) * Math.PI / 180));
    out.push(['Start', Math.abs(bias) < 3 ? 'Linie etwa ausgeglichen: dorthin, wo du freien Wind hast.'
      : `<b>${bias > 0 ? 'Am Startschiff' : 'Am Pin'}</b> starten, rund ${metresOnLine} m Vorsprung.`]);

    const push = currentAlong(samples(c.pin, c.boat), c.axis)?.along ?? 0;
    if (Math.abs(push) >= 3) {
      out.push(['Strom an der Linie', push > 0 ? `Er schiebt dich mit ${num(push, 0)} m/min über die Linie: <b>Abstand halten</b>, Frühstartgefahr.`
        : `Er hält dich mit ${num(-push, 0)} m/min zurück: <b>näher heran</b> als gewohnt.`]);
    }

    // Je Kreuz: Zeit ueber die linke gegen die rechte Ecke (Winddruck, Dreher und Strom zusammen)
    c.upwind.forEach((beat, index) => {
    const f = c.fields[index], title = beat.name;
    if (!f) {
      out.push([title, 'Nicht zu beurteilen, die Leylines laufen nicht zusammen.']);
    } else if (f.land.left || f.land.right) {
      const free = f.land.left && f.land.right ? null : f.land.left ? 'right' : 'left';
      out.push([title, free ? `Die ${free === 'left' ? 'rechte' : 'linke'} Seite endet an Land: Platz ist <b>${side(free)}</b>.`
        : 'Das Ufer begrenzt beide Seiten: gewendet wird am Ufer, nicht auf der Leyline. Welche Seite schneller ist, wird dann nicht berechnet.']);
    } else {
      const rows = reasons(c, beat, f);
      const total = rows.reduce((sum, r) => sum + (r.counts ? r.seconds : 0), 0);   // + = rechts
      const limit = Math.max(15, 0.02 * 60 * Math.min(f.left.minutes, f.right.minutes));
      const name = total > 0 ? 'Rechts' : 'Links';
      const verdict = Math.abs(total) < limit
        ? 'Kein klarer Vorteil für eine Seite. Nach Drehern und Böen auf dem Wasser segeln.'
        : `<b>${name}</b> ist rund ${num(Math.round(Math.abs(total) / 5) * 5, 0)} s schneller.`;
      const list = rows.map((r) => `<li>${r.title}: ${r.counts ? `<b>${num(Math.abs(r.seconds), 0)} s für ${r.seconds > 0 ? 'rechts' : 'links'}</b>` : 'praktisch gleich'}<br><small>${r.text}</small></li>`);
      out.push([title, `${verdict}<ul>${list.join('')}</ul>`]);
    }

    // Anlieger auf die Luvtonne: Wohin versetzt der Strom das Boot auf diesem letzten Schlag?
    // side -1 = Steuerbordbug (rechte Leyline), +1 = Backbordbug (linke Leyline)
    const current = getCurrent();
    if (f && current) {
      for (const [name, line, tack] of [['left', f.left.upper, 1], ['right', f.right.upper, -1]]) {
        const lee = (c.wind.dir + tack * TACK + tack * 90) * Math.PI / 180;           // Richtung nach Lee, quer zum Boot
        const flows = line.map((q) => current.at(q.x, q.y)).filter(Boolean);
        if (!flows.length) continue;
        const drift = flows.reduce((sum, v) => sum + v.speed * Math.cos(v.dir * Math.PI / 180 - lee), 0) / flows.length;
        const metresOff = drift * (line.at(-2)?.t ?? 0);                              // + nach Lee, - nach Luv
        if (Math.abs(metresOff) < 30) continue;
        out.push([`Anlieger von ${side(name)}${index ? ' auf Tonne 2' : ''}`, metresOff > 0
          ? `Der Strom versetzt dich rund ${metres(metresOff)} nach Lee: <b>später wenden</b>, sonst erreichst du die Tonne nicht.`
          : `Der Strom versetzt dich rund ${metres(-metresOff)} nach Luv: <b>früher wenden</b>, sonst überstehst du.`]);
      }
    }
    });
    return `<h2>Segelhinweise</h2>${out.map(([title, text]) => `<div class="tip"><b>${title}</b><br>${text}</div>`).join('')}`
      + '<small>Aus Modellen gerechnet und ungeprüft, der Blick aufs Wasser geht vor. Tippe in die Bahn für Wind und Strom an einer Stelle.</small>';
  }

  const inside = (p, polygon) => polygon.reduce((hit, a, i) => {
    const b = polygon[(i + 1) % polygon.length];
    return (a.y > p.y) !== (b.y > p.y) && p.x < a.x + (p.y - a.y) / (b.y - a.y) * (b.x - a.x) ? !hit : hit;
  }, false);

  // Angetippter Punkt in der Naehe der Bahn: Wind, Strom und welcher Bug dort mehr Hoehe macht
  function describe(p) {
    if (!active || !course) return null;
    const c = course;
    if (Math.hypot(p.x - c.center.x, p.y - c.center.y) > 0.7 * c.size || !isWater(p.x, p.y)) return null;
    const wind = c.source.at(p.x, p.y);
    if (!wind) return null;
    const flow = getCurrent()?.at(p.x, p.y);
    const water = NM / speedsAt(c.cls.bands, wind.speed).beat / Math.cos(TACK * Math.PI / 180);
    // Hoehengewinn gegen den mittleren Wind der Bahn; side -1 = Steuerbordbug, +1 = Backbordbug
    const climb = (side) => water * Math.cos((wind.dir + side * TACK - c.wind.dir) * Math.PI / 180)
      + (flow ? flow.speed * Math.cos((flow.dir - c.wind.dir) * Math.PI / 180) : 0);
    const starboard = climb(-1), port = climb(1), more = Math.abs(starboard - port);
    const turn = diff(wind.dir, c.wind.dir);
    const outlines = c.fields.filter(Boolean).map((f) => [...f.left.lower, ...[...f.left.upper].reverse(), ...f.right.upper, ...[...f.right.lower].reverse()]);
    return `<b>${num(wind.speed)} kn aus ${deg(wind.dir)}</b><br>`
      + (Math.abs(turn) < 2 ? 'wie im Mittel der Bahn' : `${num(Math.abs(turn), 0)}° ${turn > 0 ? 'rechts' : 'links'} vom Mittel der Bahn`)
      + (flow ? `<br>Strom ${num(flow.speed, 0)} m/min nach ${COMPASS[Math.round(flow.dir / 22.5) % 16]}` : '')
      + `<br>${more < 4 ? 'Beide Bugs machen gleich viel Höhe.' : `<b>${starboard > port ? 'Steuerbordbug' : 'Backbordbug'}</b> macht mehr Höhe (+${num(more, 0)} m/min).`}`
      + (outlines.length && !outlines.some((o) => inside(p, o)) ? '<br>Außerhalb der Leylines.' : '')
      + (!$('rZones').checked ? '' : c.upwind.map((beat, i) => {
        const f = c.fields[i];
        if (!f || !inside(p, [...f.left.lower, ...[...f.left.upper].reverse(), ...f.right.upper, ...[...f.right.lower].reverse()])) return '';
        const kind = zoneAt(c, beat, p), angle = TACK + (kind === 3 ? -1 : 1) * Math.abs(offWind(c, p, beat.mark));
        return `<br>Tonne ${num(angle, 0)}° zum Kurs: ${kind === 3 ? 'Streckbug' : `Risiko ${ZONES[kind].name}`}`;
      }).join(''));
  }

  // ---------------------------------------------------------------- Auswertung
  const samples = (a, b, n = 7) => Array.from({ length: n }, (_, i) => {
    const f = (i + 0.5) / n;
    return { x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f };
  });
  const bearing = (a, b) => norm(Math.atan2(b.x - a.x, b.y - a.y) * 180 / Math.PI);
  // Stroemung laengs und quer zu einer Richtung, in m/min
  function currentAlong(points, direction) {
    const current = getCurrent();
    const values = current ? points.map((p) => current.at(p.x, p.y)).filter(Boolean) : [];
    if (!values.length) return null;
    const along = values.reduce((s, v) => s + v.speed * Math.cos((v.dir - direction) * Math.PI / 180), 0) / values.length;
    const cross = values.reduce((s, v) => s + v.speed * Math.sin((v.dir - direction) * Math.PI / 180), 0) / values.length;
    return { along, cross };
  }

  function legs() {
    const c = course;
    return pairs(c.list).map(([from, to]) => {
      const code = from + to, a = c.at[from], b = c.at[to], type = KIND[code];
      const dist = Math.hypot(b.x - a.x, b.y - a.y), dir = bearing(a, b);
      const points = samples(a, b);
      const wind = average(points.map((p) => c.source.at(p.x, p.y))) ?? c.wind;
      const flow = currentAlong(points, dir);
      const water = 1852 / speedsAt(c.cls.bands, wind.speed)[type];     // m/min durchs Wasser (Kreuz: Luvgewinn)
      const ground = Math.max(5, water + (flow?.along ?? 0));
      // Auf Kreuz und Vorwind zaehlt bei schiefem Schenkel nur der Weg gegen bzw. mit dem Wind
      const off = type === 'beat' ? diff(dir, wind.dir) : type === 'run' ? diff(dir, wind.dir + 180) : 0;
      const gain = dist * Math.cos(Math.min(TACK, Math.abs(off)) * Math.PI / 180);
      return { code, from, to, type, dist, dir, wind, flow, minutes: gain / ground, still: gain / water };
    });
  }

  // Vergleich der linken und rechten Seite der Kreuz (Blick nach Luv)
  function sides({ from }) {
    const c = course;
    const side = (sign) => {
      const points = [0.25, 0.5, 0.75].flatMap((f) => [0.15, 0.3].map((o) => move(move(from, c.axis, f * c.length), c.axis + sign * 90, o * c.length)));
      const wet = points.filter((p) => isWater(p.x, p.y));
      const wind = average(wet.map((p) => c.source.at(p.x, p.y)));
      return wind && { wind, flow: currentAlong(wet, c.axis), land: 1 - wet.length / points.length };
    };
    return { left: side(-1), right: side(1) };
  }

  function warnings() {
    const c = course, out = [];
    const named = [['Tonne 1', c.mark1], ...(c.mark2 ? [['Tonne 2', c.mark2]] : []), ['Leetor', c.ref],
      ...(c.gate3 ? [['Tor 3', c.gate3]] : []), ['Pin', c.pin], ['Startschiff', c.boat], ...(c.type !== 'L' ? [['Ziel', c.finish]] : [])];
    for (const [name, p] of named) {
      const d = depthAt(p.x, p.y);
      if (d === null) out.push(`${name} liegt außerhalb des Revierausschnitts.`);
      else if (d <= 0.5) out.push(`<b>${name} liegt an Land.</b>`);
      else if (meta.hasDepth && !meta.depthOffset && d < 3) out.push(`${name}: nur ${num(d)} m Wasser.`);
      else if (surveyed(p) !== null && surveyed(p) < SHALLOW) out.push(`<b>${name}: nur ${floor1(surveyed(p))} m Wasser.</b>`);
      else if ([0, 45, 90, 135, 180, 225, 270, 315].some((a) => { const q = move(p, a, 60); return !isWater(q.x, q.y); })) out.push(`${name} liegt weniger als 60 m vom Ufer oder einer Mole.`);
    }
    for (const [name, a, b] of [...c.path, ['Startlinie', c.pin, c.boat]]) {
      if (samples(a, b, 30).some((p) => !isWater(p.x, p.y))) out.push(`<b>${name} führt über Land.</b>`);
    }
    const t = c.depth;
    if (t && (t.share > 0 || t.lines.length)) {
      const where = t.lines.map((l) => `${l.name} bis ${floor1(l.min)} m`).join(', ');
      out.push(`<b>Flachwasser unter ${SHALLOW} m:</b> ${t.share > 0 ? `${Math.max(1, Math.round(100 * t.share))} % der Bahnfläche (auf der Karte rot), ` : ''}flachste Stelle ${floor1(t.min)} m.`
        + (where ? `<br><small>${where}</small>` : ''));
    }
    return out;
  }

  function report() {
    if (!course) {
      $('rTips').innerHTML = '';
      $('rShort').innerHTML = `<p>${getWind() ? 'Für diesen Zeitpunkt gibt es keine Winddaten.' : 'Die Wetterdaten werden noch geladen …'} </p>`;
      $('rResult').innerHTML = '';
      return;
    }
    const c = course, list = legs(), total = list.reduce((s, l) => s + l.minutes, 0), still = list.reduce((s, l) => s + l.still, 0);
    const low = c.target * (1 - c.cls.tolerance), high = c.target * (1 + c.cls.tolerance);
    const hasFlow = list.some((l) => l.flow);
    // Startlinie
    const lineWind = average(samples(c.pin, c.boat).map((p) => c.source.at(p.x, p.y))) ?? c.wind;
    const bias = diff(lineWind.dir, c.axis);
    const favoured = bias > 0 ? 'Startschiff' : 'Pin';

    // Schraeglage: + = Tonne 1 rechts vom Wind, dann ist der Schlag auf Backbordbug laenger
    const skew = diff(c.axis, c.wind.dir);
    const port = Math.abs(skew) < TACK ? Math.sin((TACK + skew) * Math.PI / 180) : +(skew > 0);
    const share = Math.abs(skew) < TACK ? port / (port + Math.sin((TACK - skew) * Math.PI / 180)) : port;
    const lies = Math.abs(skew) < 3 ? 'auf dem Wind' : `${num(Math.abs(skew), 0)}° ${skew > 0 ? 'rechts' : 'links'} vom Wind`;
    const tacks = `${num(100 * Math.max(share, 1 - share), 0)} % ${share >= 0.5 ? 'Backbordbug' : 'Steuerbordbug'}`;
    $('rAlign').setAttribute('aria-pressed', String($('rAxisAuto').checked));
    $('rAlign').textContent = $('rAxisAuto').checked ? '✔ Liegt auf dem Wind und dreht mit' : 'Auf den Wind ausrichten';
    $('rWind').textContent = `${num(c.wind.speed)} kn aus ${deg(c.wind.dir)} im Bahngebiet · ${c.source.label}`
      + (hasFlow ? ` · ${getCurrent().label()}` : '');

    // ---- Kurzfassung: das Wichtigste auf einen Blick
    const ok = total >= low && total <= high;
    const w = warnings();
    c.fields.forEach((field, i) => {
      const ashore = ['left', 'right'].filter((k) => field?.land[k]).map((k) => (k === 'left' ? 'links' : 'rechts'));
      if (ashore.length) w.push(`Ufer begrenzt das Spielfeld ${ashore.join(' und ')}${c.upwind.length > 1 ? ` (${c.upwind[i].name})` : ''}.`);
    });
    if (c.wind.speed < 5) w.push('Unter 5 kn: außerhalb der Tabelle, Zeiten nicht verlässlich.');
    if (Math.abs(skew) >= TACK) w.push('<b>Keine Kreuz mehr:</b> Tonne 1 lässt sich in einem Schlag anliegen.');
    $('rShort').innerHTML = `<div><span class="big">${metres(c.length)}</span> Kreuz · ${c.signal}</div>`
      + `<div class="facts">${w.length ? `<span class="bad">⚠ ${w.length}</span>` : ''}<span class="${ok ? '' : 'bad'}">Zeit <b>${num(total, 0)}</b> / ${c.target} min ${ok ? '✔' : '✖'}</span>`
      + `<span>Start: <b>${Math.abs(bias) < 2 ? 'ausgeglichen' : `${favoured} +${num(Math.abs(bias), 0)}°`}</b></span>`
      + `<span>Kurs ${deg(c.axis)}: <b>${lies}</b></span>`
      + (Math.abs(skew) >= 3 ? `<span>Kreuz: ${tacks}</span>` : '')
      + `<span>Wind ${num(c.wind.speed)} kn aus ${deg(c.wind.dir)}</span>`
      + (c.depth ? `<span>Tiefe im Mittel <b>${num(c.depth.mean)} m</b></span>` : '') + '</div>'
      + (w.length ? `<div class="warn">${w.join('<br>')}</div>` : '');

    $('rTips').innerHTML = tips(c, bias) + (!$('rZones').checked ? '' : '<h2>Risikozonen</h2>'
      + ZONES.filter((_, i) => i < 3 || Math.abs(skew) >= 3).map((z) => `<div><span style="display:inline-block;width:12px;height:12px;margin-right:6px;background:${z.color}"></span><b>${z.name}</b> <small>${z.text}</small></div>`).join('')
      + `<small>Gerechnet mit dem mittleren Wind der Bahn und ${2 * TACK}° Wendewinkel, ohne Strom.${Math.abs(skew) >= 3 ? ' Gestrichelt: Switchpoint, dort führen beide Bugs gleich gut zur Tonne.' : ''}</small>`);

    // ---- Details
    const out = [];
    out.push(`<p>Kreuz ${num(c.length / NM, 2)} sm · Tabelle ${c.band.label}<br><small>${c.source.label}</small></p>`);
    out.push(`<p>Zeitrahmen ${num(low, 0)}–${num(high, 0)} min`
      + (hasFlow ? ` · durch Strömung ${signed(total - still, 1)} min` : '') + '</p>');
    out.push(`<p><b>Startlinie</b> ${c.line} m (Faustregel): ${Math.abs(bias) < 2 ? 'etwa ausgeglichen' : `<b>${favoured}</b> bevorzugt, ca. ${Math.round(c.line * Math.sin(Math.abs(bias) * Math.PI / 180))} m`}</p>`);

    if (c.trapezoid) {
      const apart = 2 / 3 * c.length * Math.sin((c.cls.trapez_angle ?? 70) * Math.PI / 180);
      out.push(`<p><b>Abstand innen – außen</b>: ${metres(apart)} zwischen den beiden Kreuz-Achsen (4–1 und 3–2).</p>`);
    }

    // Seiten und Spielfeld, je Kreuz
    c.upwind.forEach((beat, index) => {
    const { left, right } = sides(beat), field = c.fields[index];
    const which = c.upwind.length > 1 ? ` – ${beat.name}` : '';
    if (left && right) {
      const pressure = (right.wind.speed / left.wind.speed - 1) * 100;
      const cell = (s) => `<td>${num(s.wind.speed)} kn</td><td>${signed(diff(s.wind.dir, c.axis))}°</td>${hasFlow ? `<td>${s.flow ? signed(s.flow.along) : '–'}</td>` : ''}`;
      const notes = [];
      if (Math.abs(pressure) >= 4) notes.push(`mehr Druck ${pressure > 0 ? 'rechts' : 'links'} (${num(Math.abs(pressure), 0)} %)`);
      if (left.flow && right.flow && Math.abs(right.flow.along - left.flow.along) >= 3) notes.push(`günstigerer Strom ${right.flow.along > left.flow.along ? 'rechts' : 'links'}`);
      const shift = diff(right.wind.dir, left.wind.dir);
      if (Math.abs(shift) >= 4) notes.push(`rechts dreht der Wind ${num(Math.abs(shift), 0)}° ${shift > 0 ? 'weiter nach rechts' : 'weiter nach links'} als links`);
      out.push(`<p><b>Kreuz: linke und rechte Seite</b>${which} (Blick nach Luv)</p>` + '<table><tr><th></th><th>Wind</th><th>Dreher</th>'
        + `${hasFlow ? '<th>Strom m/min</th>' : ''}</tr><tr><td>links</td>${cell(left)}</tr><tr><td>rechts</td>${cell(right)}</tr></table>`
        + `<p>${notes.length ? notes.join('; ') : 'Kein nennenswerter Unterschied.'}</p>`);
    }

    // Spielfeld zwischen den Leylines
    if (field) {
      const { width, water } = field;
      const room = (k) => Math.min(width[k], water.bank[k] ?? Infinity);
      const text = (k) => (room(k) < width[k] ? `${room(k) < 20 ? 'Ufer reicht bis an die Bahnachse' : `${metres(room(k))} bis zum Ufer`} (Leyline läge bei ${metres(width[k])})` : metres(width[k]));
      const more = room('right') - room('left');
      out.push(`<p><b>Spielfeld</b>${which} (${index ? 'rosa' : 'gelb'}: Wasser zwischen den Leylines)<br>links ${text('left')}<br>rechts ${text('right')}<br><small>Abstand zur Bahnachse, beim Ufer an der engsten Stelle.</small>`
        + `<br>${Math.abs(more) < 0.08 * (room('left') + room('right')) / 2 ? 'etwa symmetrisch' : `${more > 0 ? 'rechts' : 'links'} ist mehr Platz (${metres(Math.abs(more))})`}</p>`);
      if (!index) out.push(`<p><small>Wendewinkel ${2 * TACK}°, Wind${hasFlow ? ' und Strom' : ''} an jeder Stelle der Linie. Ohne Abdeckung durch andere Boote und ohne pendelnden Wind.</small></p>`);
    } else {
      out.push('<p class="warn">Leylines nicht darstellbar: Wind oder Strom lassen die Linien nicht zusammenlaufen.</p>');
    }
    });

    // Schenkel
    const types = { beat: 'Kreuz', run: 'Vorwind', reach: 'Raum' };
    const unique = [...new Map(list.map((l) => [l.code, l])).values()];
    out.push('<p><b>Schenkel</b></p><table><tr><th>Schenkel</th><th>Kurs</th><th>Länge</th><th>Wind</th>'
      + `${hasFlow ? '<th title="plus = schiebt, minus = bremst">Strom</th>' : ''}</tr>`
      + unique.map((l) => `<tr><td>${c.names[l.from]}–${c.names[l.to]}<br><small>${types[l.type]}</small></td><td>${deg(l.dir)}</td><td>${metres(l.dist)}</td><td>${num(l.wind.speed)}</td>${hasFlow ? `<td>${l.flow ? signed(l.flow.along) : '–'}</td>` : ''}</tr>`).join('') + '</table>');
    if (hasFlow) out.push('<p><small>Strom in m/min entlang des Schenkels: + schiebt, − bremst (auf der Kreuz gegenüber Luv).</small></p>');

    const marks = [['1', c.mark1], ...(c.mark2 ? [['2', c.mark2]] : []), ...(c.gate3 ? [['3s', c.gate3S], ['3p', c.gate3P]] : []),
      [c.type === 'T' ? '3s' : '4s', c.gateS], [c.type === 'T' ? '3p' : '4p', c.gateP], ['Pin', c.pin], ['Startschiff', c.boat],
      ...(c.type !== 'L' ? [['Ziel A', c.finishA], ['Ziel B', c.finishB]] : [])];
    const gpsOpen = $('rResult').querySelector('details')?.open;
    out.push(`<details${gpsOpen ? ' open' : ''}><summary>Positionen zum Auslegen (GPS)</summary><table>${marks.map(([name, p]) => { const [lon, lat] = lonLat(p.x, p.y); return `<tr><td>${name}</td><td>${lat.toFixed(5)}° N</td><td>${lon.toFixed(5)}° O</td></tr>`; }).join('')}</table></details>`);
    const orders = c.trapezoid ? ['I', 'O'].map((t) => `<b>${t}${c.beats}:</b> ${orderText(t, sequence(t, c.beats))}`).join('.<br>') + `.<br>Trapez ${c.cls.trapez_angle ?? 70}°.`
      : `<b>${c.signal}:</b> ${orderText(c.type, c.list)}.${c.type === 'L' ? ' Ziel ist die Startlinie.' : ''}`;
    out.push(`<p><small>${orders} Bahnlänge aus der Sollzeitentabelle. ${hasFlow ? 'Wind und Strömung kommen' : 'Der Wind kommt'} aus Modellen und ${hasFlow ? 'sind' : 'ist'} ungeprüft.</small></p>`);
    $('rResult').innerHTML = out.join('');
  }

  // Erster Ort: moeglichst die ganze Bahn auf dem Wasser, dann moeglichst weit weg vom Ufer
  function place() {
    const c = layout();
    if (!c) return false;
    const shape = [...c.path.map(([, a, b]) => [a, b]), [c.pin, c.boat], ...(c.type === 'W' ? [[c.mark1, c.finish]] : [])]
      .flatMap(([a, b]) => samples(a, b, 8)).map((p) => ({ x: p.x - ref.x, y: p.y - ref.y }));
    const middle = { x: c.center.x - ref.x, y: c.center.y - ref.y };
    let best = null;
    for (let y = -sizeY / 2; y <= sizeY / 2; y += 200) {
      for (let x = -sizeX / 2; x <= sizeX / 2; x += 200) {
        const dry = shape.reduce((n, p) => n + !isWater(x + p.x, y + p.y), 0);
        if (best && dry > best.dry) continue;
        let room = 0;
        while (room < 800 && [0, 60, 120, 180, 240, 300].every((a) => { const q = move({ x: x + middle.x, y: y + middle.y }, a, room + 200); return isWater(q.x, q.y); })) room += 200;
        // bei Gleichstand naeher an der Revier-Mitte
        const score = room - 0.1 * Math.hypot(x + middle.x, y + middle.y);
        if (!best || dry < best.dry || score > best.score) best = { x, y, dry, score };
      }
    }
    ref = { x: best.x, y: best.y };
    return true;
  }

  // Draufsicht auf die Bahn, passend zum sichtbaren Teil der Karte (siehe fitView in app.js)
  function show() {
    const mid = course.center;
    const view = camera.view?.enabled ? camera.view : { offsetX: 0, offsetY: 0 };
    const free = Math.max(200, Math.min(innerWidth + 2 * view.offsetX, innerHeight - 2 * view.offsetY));
    const perUnit = 2 * Math.tan(camera.fov * Math.PI / 360);          // sichtbare Hoehe je Abstand
    const d = (innerWidth <= 700 ? 1.6 : 1.35) * (course.size + OFFSET) * innerHeight / (perUnit * free);
    controls.target.set(mid.x, mid.y, 0);
    camera.position.set(mid.x, mid.y - 1, d);
    controls.update();
  }

  function update() {
    // Auswahl "Wind" ist dieselbe wie die Ansicht im Wind-Menue
    if ($('rMode').options.length !== $('wMode').options.length) $('rMode').innerHTML = $('wMode').innerHTML;
    $('rMode').value = $('wMode').value;
    if (!active) return;
    course = layout();
    draw();
    report();
    if (course && !placed) {                      // beim ersten Mal (sobald Winddaten da sind) passend hinlegen
      placed = true;
      if (place()) { course = layout(); draw(); report(); show(); }
    }
  }

  // ---------------------------------------------------------------- Verschieben
  const ray = new THREE.Raycaster(), plane = new THREE.Plane(new THREE.Vector3(0, 0, 1), -25);
  const pointer = (e) => new THREE.Vector2(e.clientX / innerWidth * 2 - 1, 1 - e.clientY / innerHeight * 2);
  const onPlane = (e) => { ray.setFromCamera(pointer(e), camera); return ray.ray.intersectPlane(plane, new THREE.Vector3()); };
  const screen = (p) => {
    const v = new THREE.Vector3(p.x, p.y, 25).project(camera);
    return [(v.x + 1) / 2 * innerWidth, (1 - v.y) / 2 * innerHeight];
  };
  // Beim Ziehen wird nur die fertige Zeichnung mitgeschoben. Leylines, Zeiten und Hinweise zu rechnen
  // dauert zu lange fuer jede Bewegung, das geschieht erst beim Loslassen.
  const shift = () => { if (drawnAt) group.position.set(ref.x - drawnAt.x, ref.y - drawnAt.y, 0); };
  // Abstand eines Bildschirmpunkts zur Strecke zwischen zwei Bahnpunkten, in Pixeln
  const gap = (x, y, a, b) => {
    const [ax, ay] = screen(a), [bx, by] = screen(b);
    const along = Math.max(0, Math.min(1, ((x - ax) * (bx - ax) + (y - ay) * (by - ay)) / ((bx - ax) ** 2 + (by - ay) ** 2 || 1)));
    return Math.hypot(ax + along * (bx - ax) - x, ay + along * (by - ay) - y);
  };
  // Greifbar sind Tonnen und Boote, etwas knapper auch die Bahn- und Startlinien
  const touched = (e) => {
    const c = course, touch = e.pointerType === 'touch';
    const marks = [c.ref, c.mark1, c.mark2, c.gate3, c.start, c.finish, c.pin, c.boat].filter(Boolean);
    const lines = [...c.path.map(([, a, b]) => [a, b]), [c.pin, c.boat], [c.finishA, c.finishB]];
    return marks.some((p) => gap(e.clientX, e.clientY, p, p) < (touch ? 34 : 18))
      || lines.some(([a, b]) => gap(e.clientX, e.clientY, a, b) < (touch ? 18 : 10));
  };
  let grab = null;
  const drop = () => { grab = null; controls.enabled = true; update(); };
  dom.addEventListener('pointerdown', (e) => {
    if (grab && !e.isPrimary) {                  // zweiter Finger: doch zoomen oder drehen, Bahn zurueck
      ref = grab.from;
      drop();
      return;
    }
    if (!active || !course || moving || !e.isPrimary || e.button !== 0 || e.shiftKey || !touched(e)) return;
    const hit = onPlane(e);
    if (!hit) return;
    grab = { dx: ref.x - hit.x, dy: ref.y - hit.y, from: { ...ref } };
    controls.enabled = false;                    // waehrend des Ziehens dreht sich die Karte nicht
  }, { capture: true });
  const follow = (e) => {
    const hit = onPlane(e);
    if (hit) ref = { x: hit.x + grab.dx, y: hit.y + grab.dy };
  };
  addEventListener('pointermove', (e) => {
    if (!grab || !e.isPrimary) return;
    follow(e);
    shift();
  });
  const release = (e) => {
    if (!grab || !e.isPrimary) return;
    if (e.type === 'pointerup') follow(e);
    drop();
  };
  addEventListener('pointerup', release);
  addEventListener('pointercancel', release);

  // ---------------------------------------------------------------- Versetzen: Karte unter der Bahn schieben
  let moving = null, settle = 0;
  function startMoving() {
    if (!course) return;
    show();
    moving = { left: controls.mouseButtons.LEFT, one: controls.touches.ONE, rotate: controls.enableRotate };
    controls.mouseButtons.LEFT = THREE.MOUSE.PAN;
    controls.touches.ONE = THREE.TOUCH.PAN;
    controls.enableRotate = false;
    $('moveBar').hidden = false;
    $('dock').classList.remove('s-half', 's-full');
    $('dock').classList.add('s-peek');
    // erst nach dem Einklappen ausrichten, dann liegt die Bahn genau in der sichtbaren Mitte
    setTimeout(() => { if (moving) show(); }, 60);
  }
  function stopMoving() {
    if (!moving) return;
    controls.mouseButtons.LEFT = moving.left;
    controls.touches.ONE = moving.one;
    controls.enableRotate = moving.rotate;
    moving = null;
    $('moveBar').hidden = true;
    update();
  }
  controls.addEventListener('change', () => {
    if (!moving || !course) return;
    const next = { x: controls.target.x - (course.center.x - course.ref.x), y: controls.target.y - (course.center.y - course.ref.y) };
    if (Math.hypot(next.x - ref.x, next.y - ref.y) < 0.5) return;
    ref = next;
    shift();
    clearTimeout(settle);                        // neu rechnen, sobald die Karte kurz stillsteht
    settle = setTimeout(update, 200);
  });
  $('rMove').onclick = startMoving;
  $('moveDone').onclick = stopMoving;

  // ---------------------------------------------------------------- Bedienung
  // grosse Tasten bedienen die (unsichtbaren) Auswahlfelder
  const syncButtons = () => {
    for (const seg of document.querySelectorAll('.seg[data-for]')) {
      for (const b of seg.children) b.setAttribute('aria-pressed', String(b.dataset.v === $(seg.dataset.for).value));
    }
  };
  for (const seg of document.querySelectorAll('.seg[data-for]')) {
    for (const b of seg.children) {
      b.onclick = () => { const input = $(seg.dataset.for); input.value = b.dataset.v; input.dispatchEvent(new Event('change')); };
    }
  }
  for (const b of document.querySelectorAll('[data-step]')) {
    b.onclick = () => {
      const input = $(b.dataset.step);
      let value = (+input.value || 0) + +b.dataset.by;
      value = input.id === 'rAxis' ? norm(value) : Math.max(+input.min, Math.min(+input.max, value));
      input.value = value;
      input.dispatchEvent(new Event('change'));
    };
  }
  $('rClass').innerHTML = Object.entries(classes).map(([id, c]) => `<option value="${id}">${c.name}</option>`).join('');
  $('rTarget').value = classes[$('rClass').value].target_min;
  for (const id of ['rClass', 'rType', 'rFinish', 'rBeats', 'rTarget', 'rBoats', 'rLine', 'rAxisAuto', 'rAxis', 'rLay', 'rZones']) {
    $(id).addEventListener('change', () => {
      if (id === 'rAxis') $('rAxisAuto').checked = false;      // von Hand gedreht: Bahn bleibt so liegen
      syncButtons();
      $('rFinishRow').hidden = $('rType').value !== 'UD';
      update();
    });
  }
  syncButtons();
  $('rAlign').onclick = () => { $('rAxisAuto').checked = true; update(); };
  $('rMode').onchange = (e) => { $('wMode').value = e.target.value; $('wMode').dispatchEvent(new Event('change')); };
  $('rShow').onchange = async (e) => {
    active = e.target.checked;
    group.visible = active;
    $('rPanel').hidden = !active;
    if (!active) { stopMoving(); return; }
    ref ??= openWater();
    update();
    if (placed) show();
    await getCurrent()?.ensure();                 // Stroemung nachladen, falls vorhanden
    update();
  };
  $('rCenter').onclick = () => {                  // Bahn in die Bildmitte holen
    ray.setFromCamera(new THREE.Vector2(0, 0), camera);
    const hit = ray.ray.intersectPlane(plane, new THREE.Vector3());
    if (hit) { ref = { x: hit.x, y: hit.y }; update(); }
  };

  return { update, stopMoving, describe };
}
