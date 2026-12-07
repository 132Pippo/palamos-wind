// Regattabahn: Laenge aus Sollzeit und Wind, Ausrichtung am Wind, mit der Maus verschiebbar.
// Bahn: Dreieck 45/90/45 mit Ziel in Luv (TW), Bezugspunkt = Mitte des Leetors (World Sailing RMM).
import * as THREE from 'three';

const NM = 1852;
const OFFSET = 0.05 * NM;           // Start unter dem Leetor, Ziel ueber Tonne 1
const R2 = Math.SQRT2;
const FINISH_WIDTH = 60;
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

// Sollzeit = fest (Start- und Zielstueck) + Faktor * Kreuzlaenge  ->  nach der Kreuzlaenge aufloesen
export function beatLength(band, beats, target) {
  const triangle = R2 * band.reach;
  let perNm = 2 * band.beat + triangle;
  if (beats >= 3) perNm += band.beat + band.run;
  if (beats >= 4) perNm += band.beat + triangle;
  return (target - 2 * 0.05 * band.beat) / perNm;       // in Seemeilen
}
const ORDER = { 2: 'Start – 1 – 2 – 3s – Ziel', 3: 'Start – 1 – 2 – 3s – 1 – 3s/3p – Ziel', 4: 'Start – 1 – 2 – 3s – 1 – 3s/3p – 1 – 2 – 3s – Ziel' };
const LEGS = { 2: ['S1', '12', '23', '3F'], 3: ['S1', '12', '23', '31', '13', '3F'], 4: ['S1', '12', '23', '31', '13', '31', '12', '23', '3F'] };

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
  // Liefert eine Funktion (x, y) -> { speed (kn), dir (woher) } und eine Beschreibung
  function windSource() {
    const wind = getWind();
    if ($('rSource').value === 'own') {
      const speed = Math.max(1, +$('rSpeed').value || 10), dir = norm(+$('rDir').value || 0);
      const shape = wind?.terrain(dir);                  // Gelaendewirkung fuer diese Richtung, falls gerechnet
      if (!shape) return { at: () => ({ speed, dir }), label: 'eigene Messung (überall gleich)', terrain: false };
      const base = shape(ref.x, ref.y);
      return {
        at: (x, y) => { const e = shape(x, y); return { speed: speed * e.factor / base.factor, dir: norm(dir + e.turn - base.turn) }; },
        label: 'eigene Messung am Bezugspunkt, Geländewirkung ringsum', terrain: true,
      };
    }
    if (!wind?.ready()) return null;
    return { at: (x, y) => wind.at(x, y), label: `Vorhersage ${wind.label()}`, terrain: wind.hasTerrain() };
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
    // Achse und Stärke aus dem Wind im Bahngebiet (zwei Durchgaenge, da die Laenge vom Wind abhaengt)
    let wind = source.at(ref.x, ref.y), length = 0, axis = 0, band = null;
    if (!wind) return null;
    for (let pass = 0; pass < 2; pass++) {
      band = bandFor(cls.bands, wind.speed);
      length = beatLength(band, beats, target) * NM;
      axis = $('rAxisAuto').checked ? wind.dir : norm(+$('rAxis').value || wind.dir);
      wind = average([0.1, 0.35, 0.6, 0.85].map((f) => source.at(...Object.values(move(ref, axis, f * length))))) ?? wind;
    }
    if ($('rAxisAuto').checked) { axis = Math.round(wind.dir); $('rAxis').value = axis; }
    const left = axis - 90, boats = Math.max(2, +$('rBoats').value || 20);
    const line = Math.round(boats * cls.length_m * (+$('rLine').value || 1.25));
    const mark1 = move(ref, axis, length);
    const mark2 = move(move(ref, axis, length / 2), left, length / 2);
    const start = move(ref, axis + 180, OFFSET), finish = move(mark1, axis, OFFSET);
    return {
      cls, beats, target, band, length, axis, wind, source, line, mark1, mark2, ref,
      start, finish,
      pin: move(start, left, line / 2), boat: move(start, left + 180, line / 2),
      finishA: move(finish, left, FINISH_WIDTH / 2), finishB: move(finish, left + 180, FINISH_WIDTH / 2),
      gateS: move(ref, left, 4 * cls.length_m), gateP: move(ref, left + 180, 4 * cls.length_m),
    };
  }

  // ---------------------------------------------------------------- Zeichnen
  const group = new THREE.Group();
  group.visible = false;
  scene.add(group);
  const flat = (color, opacity = 1) => new THREE.MeshBasicMaterial({ color, depthTest: false, transparent: true, opacity, side: THREE.DoubleSide });
  const dark = flat('#101820', 0.9), white = flat('#ffffff'), orange = flat('#ff9f1c'), red = flat('#e63946'), green = flat('#2a9d8f');
  function ribbon(a, b, width, material, order) {
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(len, width), material);
    mesh.position.set((a.x + b.x) / 2, (a.y + b.y) / 2, 25);
    mesh.rotation.z = Math.atan2(b.y - a.y, b.x - a.x);
    mesh.renderOrder = order;
    group.add(mesh);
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
  function draw() {
    for (const child of [...group.children]) {
      if (child.isSprite) { child.material.map.dispose(); child.material.dispose(); }   // die Sprite-Geometrie ist geteilt
      else child.geometry.dispose();
      group.remove(child);
    }
    if (!course) return;
    const c = course;
    const path = [[c.start, c.mark1], [c.mark1, c.mark2], [c.mark2, c.ref]];
    for (const [a, b] of path) { ribbon(a, b, 22, dark, 18); ribbon(a, b, 10, white, 19); }
    ribbon(c.pin, c.boat, 22, dark, 18); ribbon(c.pin, c.boat, 10, green, 19);
    ribbon(c.finishA, c.finishB, 22, dark, 18); ribbon(c.finishA, c.finishB, 10, red, 19);
    const left = c.axis - 90, right = c.axis + 90;
    dot(c.mark1, orange, 28, '1', right);
    dot(c.mark2, orange, 28, '2', left);
    dot(c.gateS, orange, 18, '3s/3p', c.axis - 60); dot(c.gateP, orange, 18);
    dot(c.pin, green, 18, 'Pin', left); dot(c.boat, green, 18, 'Startschiff', right);
    dot(c.finish, red, 16, 'Ziel', c.axis);
    dot(c.ref, white, 22);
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
    const at = { S: c.start, 1: c.mark1, 2: c.mark2, 3: c.ref, F: c.finish };
    return LEGS[c.beats].map((code) => {
      const [from, to] = code, a = at[from], b = at[to];
      const type = to === '1' || to === 'F' ? 'beat' : code === '13' ? 'run' : 'reach';
      const dist = Math.hypot(b.x - a.x, b.y - a.y), dir = bearing(a, b);
      const points = samples(a, b);
      const wind = average(points.map((p) => c.source.at(p.x, p.y))) ?? c.wind;
      const flow = currentAlong(points, dir);
      const water = 1852 / speedsAt(c.cls.bands, wind.speed)[type];     // m/min durchs Wasser (Kreuz: Luvgewinn)
      const ground = Math.max(5, water + (flow?.along ?? 0));
      return { code, from, to, type, dist, dir, wind, flow, minutes: dist / ground, still: dist / water };
    });
  }

  // Vergleich der linken und rechten Seite der Kreuz (Blick nach Luv)
  function sides() {
    const c = course;
    const side = (sign) => {
      const points = [0.25, 0.5, 0.75].flatMap((f) => [0.15, 0.3].map((o) => move(move(c.ref, c.axis, f * c.length), c.axis + sign * 90, o * c.length)));
      const wet = points.filter((p) => isWater(p.x, p.y));
      const wind = average(wet.map((p) => c.source.at(p.x, p.y)));
      return wind && { wind, flow: currentAlong(wet, c.axis), land: 1 - wet.length / points.length };
    };
    return { left: side(-1), right: side(1) };
  }

  function warnings() {
    const c = course, out = [];
    const named = [['Tonne 1', c.mark1], ['Tonne 2', c.mark2], ['Leetor', c.ref], ['Pin', c.pin], ['Startschiff', c.boat], ['Ziel', c.finish]];
    for (const [name, p] of named) {
      const d = depthAt(p.x, p.y);
      if (d === null) out.push(`${name} liegt außerhalb des Revierausschnitts.`);
      else if (d <= 0.5) out.push(`<b>${name} liegt an Land.</b>`);
      else if (meta.hasDepth && d < 3) out.push(`${name}: nur ${num(d)} m Wasser.`);
      else if ([0, 45, 90, 135, 180, 225, 270, 315].some((a) => { const q = move(p, a, 60); return !isWater(q.x, q.y); })) out.push(`${name} liegt weniger als 60 m vom Ufer oder einer Mole.`);
    }
    for (const [name, a, b] of [['Kreuz', c.ref, c.mark1], ['Schenkel 1–2', c.mark1, c.mark2], ['Schenkel 2–3', c.mark2, c.ref], ['Startlinie', c.pin, c.boat]]) {
      if (samples(a, b, 30).some((p) => !isWater(p.x, p.y))) out.push(`<b>${name} führt über Land.</b>`);
    }
    return out;
  }

  function report() {
    if (!course) { $('rResult').innerHTML = '<p>Für diesen Zeitpunkt gibt es keine Winddaten. Wähle „eigene Messung“.</p>'; return; }
    const c = course, list = legs(), total = list.reduce((s, l) => s + l.minutes, 0), still = list.reduce((s, l) => s + l.still, 0);
    const low = c.target * (1 - c.cls.tolerance), high = c.target * (1 + c.cls.tolerance);
    const hasFlow = list.some((l) => l.flow);
    const out = [];
    out.push(`<p><b>Kreuzlänge ${metres(c.length)}</b> (${num(c.length / NM, 2)} sm)<br>Wind im Bahngebiet ${num(c.wind.speed)} kn aus ${deg(c.wind.dir)} · Tabelle ${c.band.label}<br><small>${c.source.label}</small></p>`);
    if (c.wind.speed < 5) out.push('<p class="warn">Unter 5 kn: außerhalb der Tabelle, die Zeiten sind nicht verlässlich.</p>');
    const w = warnings();
    if (w.length) out.push(`<div class="warn">${w.join('<br>')}</div>`);
    out.push(`<p>Erwartete Zeit <b>${num(total, 0)} min</b> bei Sollzeit ${c.target} min (Rahmen ${num(low, 0)}–${num(high, 0)}) ${total >= low && total <= high ? '✔' : '✖'}`
      + (hasFlow ? `<br><small>davon durch Strömung ${signed(total - still, 1)} min</small>` : '') + '</p>');

    // Startlinie
    const lineWind = average(samples(c.pin, c.boat).map((p) => c.source.at(p.x, p.y))) ?? c.wind;
    const bias = diff(lineWind.dir, c.axis);
    out.push(`<p><b>Startlinie</b> ${c.line} m: ${Math.abs(bias) < 2 ? 'etwa ausgeglichen' : `<b>${bias > 0 ? 'Startschiff' : 'Pin'}</b> bevorzugt (${num(Math.abs(bias), 0)}°, ca. ${Math.round(c.line * Math.sin(Math.abs(bias) * Math.PI / 180))} m)`}</p>`);

    // Seiten der Kreuz
    const { left, right } = sides();
    if (left && right) {
      const pressure = (right.wind.speed / left.wind.speed - 1) * 100;
      const cell = (s) => `<td>${num(s.wind.speed)} kn</td><td>${signed(diff(s.wind.dir, c.axis))}°</td>${hasFlow ? `<td>${s.flow ? signed(s.flow.along) : '–'}</td>` : ''}`;
      const notes = [];
      if (Math.abs(pressure) >= 4) notes.push(`mehr Druck ${pressure > 0 ? 'rechts' : 'links'} (${num(Math.abs(pressure), 0)} %)`);
      if (left.flow && right.flow && Math.abs(right.flow.along - left.flow.along) >= 3) notes.push(`günstigerer Strom ${right.flow.along > left.flow.along ? 'rechts' : 'links'}`);
      const shift = diff(right.wind.dir, left.wind.dir);
      if (Math.abs(shift) >= 4) notes.push(`rechts dreht der Wind ${num(Math.abs(shift), 0)}° ${shift > 0 ? 'weiter nach rechts' : 'weiter nach links'} als links`);
      out.push('<p><b>Kreuz: linke und rechte Seite</b> (Blick nach Luv)</p><table><tr><th></th><th>Wind</th><th>Dreher</th>'
        + `${hasFlow ? '<th>Strom m/min</th>' : ''}</tr><tr><td>links</td>${cell(left)}</tr><tr><td>rechts</td>${cell(right)}</tr></table>`
        + `<p>${notes.length ? notes.join('; ') : 'Kein nennenswerter Unterschied.'}</p>`);
    }

    // Schenkel
    const names = { S1: 'Start–1', 12: '1–2', 23: '2–3', 31: '3–1', 13: '1–3', '3F': '3–Ziel' };
    const types = { beat: 'Kreuz', run: 'Vorwind', reach: 'Raum' };
    const unique = [...new Map(list.map((l) => [l.code, l])).values()];
    out.push('<p><b>Schenkel</b></p><table><tr><th>Schenkel</th><th>Kurs</th><th>Länge</th><th>Wind</th>'
      + `${hasFlow ? '<th title="plus = schiebt, minus = bremst">Strom</th>' : ''}</tr>`
      + unique.map((l) => `<tr><td>${names[l.code]}<br><small>${types[l.type]}</small></td><td>${deg(l.dir)}</td><td>${metres(l.dist)}</td><td>${num(l.wind.speed)}</td>${hasFlow ? `<td>${l.flow ? signed(l.flow.along) : '–'}</td>` : ''}</tr>`).join('') + '</table>');
    if (hasFlow) out.push('<p><small>Strom in m/min entlang des Schenkels: + schiebt, − bremst (auf der Kreuz gegenüber Luv).</small></p>');

    const marks = [['1', c.mark1], ['2', c.mark2], ['3s', c.gateS], ['3p', c.gateP], ['Pin', c.pin], ['Startschiff', c.boat], ['Ziel', c.finish]];
    out.push(`<details><summary>Positionen zum Auslegen (GPS)</summary><table>${marks.map(([name, p]) => { const [lon, lat] = lonLat(p.x, p.y); return `<tr><td>${name}</td><td>${lat.toFixed(5)}° N</td><td>${lon.toFixed(5)}° O</td></tr>`; }).join('')}</table></details>`);
    out.push(`<p><small>${ORDER[c.beats]}. Bahnlänge aus der Sollzeitentabelle. ${hasFlow ? 'Wind und Strömung kommen' : 'Der Wind kommt'} aus Modellen und ${hasFlow ? 'sind' : 'ist'} ungeprüft.</small></p>`);
    $('rResult').innerHTML = out.join('');
  }

  // Erster Ort: moeglichst die ganze Bahn auf dem Wasser, dann moeglichst weit weg vom Ufer
  function place() {
    const c = layout();
    if (!c) return false;
    const shape = [[c.start, c.mark1], [c.mark1, c.mark2], [c.mark2, c.ref], [c.pin, c.boat], [c.mark1, c.finish]]
      .flatMap(([a, b]) => samples(a, b, 8)).map((p) => ({ x: p.x - ref.x, y: p.y - ref.y }));
    const middle = { x: (c.mark1.x - ref.x) / 2, y: (c.mark1.y - ref.y) / 2 };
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

  // Draufsicht auf die Bahn
  function show() {
    const mid = move(course.ref, course.axis, course.length / 2);
    const d = (course.length + 2 * OFFSET) * 2.4 / Math.min(1, camera.aspect);
    controls.target.set(mid.x, mid.y, 0);
    camera.position.set(mid.x, mid.y - 1, d);
    controls.update();
  }

  function update() {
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
  let grab = null, queued = false;
  dom.addEventListener('pointerdown', (e) => {
    if (!active || !course || e.button !== 0 || e.shiftKey) return;
    const handles = [course.ref, course.mark1, course.mark2, course.start, course.finish, course.pin, course.boat];
    const near = handles.some((p) => { const [x, y] = screen(p); return Math.hypot(x - e.clientX, y - e.clientY) < (e.pointerType === 'touch' ? 34 : 18); });
    if (!near) return;
    const hit = onPlane(e);
    if (!hit) return;
    grab = { dx: ref.x - hit.x, dy: ref.y - hit.y };
    controls.enabled = false;                    // waehrend des Ziehens dreht sich die Karte nicht
  }, { capture: true });
  addEventListener('pointermove', (e) => {
    if (!grab) return;
    const hit = onPlane(e);
    if (!hit) return;
    ref = { x: hit.x + grab.dx, y: hit.y + grab.dy };
    if (!queued) { queued = true; requestAnimationFrame(() => { queued = false; update(); }); }
  });
  const release = (e) => {
    if (!grab) return;
    const hit = e.type === 'pointerup' && onPlane(e);
    if (hit) ref = { x: hit.x + grab.dx, y: hit.y + grab.dy };
    grab = null;
    controls.enabled = true;
    update();
  };
  addEventListener('pointerup', release);
  addEventListener('pointercancel', release);

  // ---------------------------------------------------------------- Bedienung
  $('rClass').innerHTML = Object.entries(classes).map(([id, c]) => `<option value="${id}">${c.name}</option>`).join('');
  $('rTarget').value = classes[$('rClass').value].target_min;
  for (const id of ['rClass', 'rBeats', 'rTarget', 'rSource', 'rSpeed', 'rDir', 'rBoats', 'rLine', 'rAxisAuto', 'rAxis']) {
    $(id).addEventListener('change', () => {
      $('rOwn').hidden = $('rSource').value !== 'own';
      $('rAxis').disabled = $('rAxisAuto').checked;
      update();
    });
  }
  $('rShow').onchange = async (e) => {
    active = e.target.checked;
    group.visible = active;
    $('rPanel').hidden = !active;
    if (!active) return;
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

  return { update, isDragging: () => !!grab };
}
