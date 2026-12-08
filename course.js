// Regattabahn: Laenge aus Sollzeit und Wind, Ausrichtung am Wind, mit der Maus verschiebbar.
// Bahn: Dreieck 45/90/45 mit Ziel in Luv (TW), Bezugspunkt = Mitte des Leetors (World Sailing RMM).
import * as THREE from 'three';

const NM = 1852;
const OFFSET = 0.05 * NM;           // Start unter dem Leetor, Ziel ueber Tonne 1
const R2 = Math.SQRT2;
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
    // Achse und Stärke aus dem Wind im Bahngebiet (zwei Durchgaenge, da die Laenge vom Wind abhaengt)
    let wind = source.at(ref.x, ref.y), length = 0, axis = 0, band = null;
    if (!wind) return null;
    for (let pass = 0; pass < 2; pass++) {
      band = bandFor(cls.bands, wind.speed);
      length = beatLength(band, beats, target) * NM;
      axis = $('rAxisAuto').checked || $('rAxis').value === '' ? wind.dir : norm(+$('rAxis').value);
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
  function playingField(c, options) {
    const gates = [c.gateS, c.gateP];                    // gateS liegt links (Blick nach Luv), gateP rechts
    const left = meet(track(c, gates[0], -1, 1, options), track(c, c.mark1, 1, -1, options));
    const right = meet(track(c, gates[1], 1, 1, options), track(c, c.mark1, -1, -1, options));
    if (!left || !right) return null;
    const offset = (p) => (p.x - c.ref.x) * Math.cos(c.axis * Math.PI / 180) - (p.y - c.ref.y) * Math.sin(c.axis * Math.PI / 180);
    const dry = (side) => [...side.lower, ...side.upper].some((p) => !isWater(p.x, p.y));
    return {
      left, right,
      width: { left: Math.max(0, -offset(left.corner)), right: Math.max(0, offset(right.corner)) },
      land: { left: dry(left), right: dry(right) },
    };
  }

  // ---------------------------------------------------------------- Zeichnen
  const group = new THREE.Group();
  group.visible = false;
  scene.add(group);
  const flat = (color, opacity = 1) => new THREE.MeshBasicMaterial({ color, depthTest: false, transparent: true, opacity, side: THREE.DoubleSide });
  const yellow = flat('#ffd60a'), area = flat('#ffd60a', 0.13);
  const dark = flat('#101820', 0.9), white = flat('#ffffff'), orange = flat('#ff9f1c'), red = flat('#e63946'), green = flat('#2a9d8f');
  function ribbon(a, b, width, material, order) {
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(len, width), material);
    mesh.position.set((a.x + b.x) / 2, (a.y + b.y) / 2, 25);
    mesh.rotation.z = Math.atan2(b.y - a.y, b.x - a.x);
    mesh.renderOrder = order;
    group.add(mesh);
  }
  function drawField(field) {
    if (!field) return;
    const { left, right } = field;
    const outline = [...left.lower, ...[...left.upper].reverse(), ...right.upper, ...[...right.lower].reverse()];
    const fill = new THREE.Mesh(new THREE.ShapeGeometry(new THREE.Shape(outline.map((p) => new THREE.Vector2(p.x, p.y)))), area);
    fill.position.z = 23;
    fill.renderOrder = 15;
    group.add(fill);
    for (const line of [left.lower, left.upper, right.lower, right.upper]) {
      for (let i = 1; i < line.length; i++) { ribbon(line[i - 1], line[i], 16, dark, 16); ribbon(line[i - 1], line[i], 8, yellow, 17); }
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
    c.field = playingField(c);                  // auch fuer die Segelhinweise gebraucht
    if ($('rLay').checked) drawField(c.field);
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
  function reasons(c) {
    const left = routeFacts(c, c.field.left, 'left'), right = routeFacts(c, c.field.right, 'right');
    if (!left || !right) return [];
    const only = (windAt, flowing) => {
      const f = playingField(c, { windAt, flowing });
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

    // Erste Kreuz: Zeit ueber die linke gegen die rechte Ecke (Winddruck, Dreher und Strom zusammen)
    const f = c.field;
    if (!f) {
      out.push(['Erste Kreuz', 'Nicht zu beurteilen, die Leylines laufen nicht zusammen.']);
    } else if (f.land.left || f.land.right) {
      const free = f.land.left && f.land.right ? null : f.land.left ? 'right' : 'left';
      out.push(['Erste Kreuz', free ? `Die ${free === 'left' ? 'rechte' : 'linke'} Seite endet an Land: Platz ist <b>${side(free)}</b>.` : 'Beide Seiten reichen an Land.']);
    } else {
      const rows = reasons(c);
      const total = rows.reduce((sum, r) => sum + (r.counts ? r.seconds : 0), 0);   // + = rechts
      const limit = Math.max(15, 0.02 * 60 * Math.min(f.left.minutes, f.right.minutes));
      const name = total > 0 ? 'Rechts' : 'Links';
      const verdict = Math.abs(total) < limit
        ? 'Kein klarer Vorteil für eine Seite. Nach Drehern und Böen auf dem Wasser segeln.'
        : `<b>${name}</b> ist rund ${num(Math.round(Math.abs(total) / 5) * 5, 0)} s schneller.`;
      const list = rows.map((r) => `<li>${r.title}: ${r.counts ? `<b>${num(Math.abs(r.seconds), 0)} s für ${r.seconds > 0 ? 'rechts' : 'links'}</b>` : 'praktisch gleich'}<br><small>${r.text}</small></li>`);
      out.push(['Erste Kreuz', `${verdict}<ul>${list.join('')}</ul>`]);
    }

    // Anlieger auf Tonne 1: Wohin versetzt der Strom das Boot auf diesem letzten Schlag?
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
        out.push([`Anlieger von ${side(name)}`, metresOff > 0
          ? `Der Strom versetzt dich rund ${metres(metresOff)} nach Lee: <b>später wenden</b>, sonst erreichst du die Tonne nicht.`
          : `Der Strom versetzt dich rund ${metres(-metresOff)} nach Luv: <b>früher wenden</b>, sonst überstehst du.`]);
      }
    }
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
    const c = course, mid = move(c.ref, c.axis, c.length / 2);
    if (Math.hypot(p.x - mid.x, p.y - mid.y) > 0.8 * c.length || !isWater(p.x, p.y)) return null;
    const wind = c.source.at(p.x, p.y);
    if (!wind) return null;
    const flow = getCurrent()?.at(p.x, p.y);
    const water = NM / speedsAt(c.cls.bands, wind.speed).beat / Math.cos(TACK * Math.PI / 180);
    // Hoehengewinn gegen den mittleren Wind der Bahn; side -1 = Steuerbordbug, +1 = Backbordbug
    const climb = (side) => water * Math.cos((wind.dir + side * TACK - c.wind.dir) * Math.PI / 180)
      + (flow ? flow.speed * Math.cos((flow.dir - c.wind.dir) * Math.PI / 180) : 0);
    const starboard = climb(-1), port = climb(1), more = Math.abs(starboard - port);
    const turn = diff(wind.dir, c.wind.dir);
    const outline = c.field && [...c.field.left.lower, ...[...c.field.left.upper].reverse(), ...c.field.right.upper, ...[...c.field.right.lower].reverse()];
    return `<b>${num(wind.speed)} kn aus ${deg(wind.dir)}</b><br>`
      + (Math.abs(turn) < 2 ? 'wie im Mittel der Bahn' : `${num(Math.abs(turn), 0)}° ${turn > 0 ? 'rechts' : 'links'} vom Mittel der Bahn`)
      + (flow ? `<br>Strom ${num(flow.speed, 0)} m/min nach ${COMPASS[Math.round(flow.dir / 22.5) % 16]}` : '')
      + `<br>${more < 4 ? 'Beide Bugs machen gleich viel Höhe.' : `<b>${starboard > port ? 'Steuerbordbug' : 'Backbordbug'}</b> macht mehr Höhe (+${num(more, 0)} m/min).`}`
      + (outline && !inside(p, outline) ? '<br>Außerhalb der Leylines.' : '');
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
      // Auf Kreuz und Vorwind zaehlt bei schiefem Schenkel nur der Weg gegen bzw. mit dem Wind
      const off = type === 'beat' ? diff(dir, wind.dir) : type === 'run' ? diff(dir, wind.dir + 180) : 0;
      const gain = dist * Math.cos(Math.min(TACK, Math.abs(off)) * Math.PI / 180);
      return { code, from, to, type, dist, dir, wind, flow, minutes: gain / ground, still: gain / water };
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
    if (c.field) {
      const ashore = ['left', 'right'].filter((k) => c.field.land[k]).map((k) => (k === 'left' ? 'links' : 'rechts'));
      if (ashore.length) w.push(`Spielfeld reicht ${ashore.join(' und ')} an Land.`);
    }
    if (c.wind.speed < 5) w.push('Unter 5 kn: außerhalb der Tabelle, Zeiten nicht verlässlich.');
    if (Math.abs(skew) >= TACK) w.push('<b>Keine Kreuz mehr:</b> Tonne 1 lässt sich in einem Schlag anliegen.');
    $('rShort').innerHTML = `<div><span class="big">${metres(c.length)}</span> Kreuz</div>`
      + `<div class="facts">${w.length ? `<span class="bad">⚠ ${w.length}</span>` : ''}<span class="${ok ? '' : 'bad'}">Zeit <b>${num(total, 0)}</b> / ${c.target} min ${ok ? '✔' : '✖'}</span>`
      + `<span>Start: <b>${Math.abs(bias) < 2 ? 'ausgeglichen' : `${favoured} +${num(Math.abs(bias), 0)}°`}</b></span>`
      + `<span>Kurs ${deg(c.axis)}: <b>${lies}</b></span>`
      + (Math.abs(skew) >= 3 ? `<span>Kreuz: ${tacks}</span>` : '')
      + `<span>Wind ${num(c.wind.speed)} kn aus ${deg(c.wind.dir)}</span></div>`
      + (w.length ? `<div class="warn">${w.join('<br>')}</div>` : '');

    $('rTips').innerHTML = tips(c, bias);

    // ---- Details
    const out = [];
    out.push(`<p>Kreuz ${num(c.length / NM, 2)} sm · Tabelle ${c.band.label}<br><small>${c.source.label}</small></p>`);
    out.push(`<p>Zeitrahmen ${num(low, 0)}–${num(high, 0)} min`
      + (hasFlow ? ` · durch Strömung ${signed(total - still, 1)} min` : '') + '</p>');
    out.push(`<p><b>Startlinie</b> ${c.line} m (Faustregel): ${Math.abs(bias) < 2 ? 'etwa ausgeglichen' : `<b>${favoured}</b> bevorzugt, ca. ${Math.round(c.line * Math.sin(Math.abs(bias) * Math.PI / 180))} m`}</p>`);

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

    // Spielfeld zwischen den Leylines
    if (c.field) {
      const { width } = c.field, more = width.right - width.left;
      out.push(`<p><b>Spielfeld</b> (gelb, zwischen den Leylines)<br>links ${metres(width.left)}, rechts ${metres(width.right)} neben der Bahnachse`
        + `<br>${Math.abs(more) < 0.08 * (width.left + width.right) / 2 ? 'etwa symmetrisch' : `${more > 0 ? 'rechts' : 'links'} ist mehr Platz (${metres(Math.abs(more))})`}</p>`);
      out.push(`<p><small>Wendewinkel ${2 * TACK}°, Wind${hasFlow ? ' und Strom' : ''} an jeder Stelle der Linie. Ohne Abdeckung durch andere Boote und ohne pendelnden Wind.</small></p>`);
    } else {
      out.push('<p class="warn">Leylines nicht darstellbar: Wind oder Strom lassen die Linien nicht zusammenlaufen.</p>');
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
    const gpsOpen = $('rResult').querySelector('details')?.open;
    out.push(`<details${gpsOpen ? ' open' : ''}><summary>Positionen zum Auslegen (GPS)</summary><table>${marks.map(([name, p]) => { const [lon, lat] = lonLat(p.x, p.y); return `<tr><td>${name}</td><td>${lat.toFixed(5)}° N</td><td>${lon.toFixed(5)}° O</td></tr>`; }).join('')}</table></details>`);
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

  // Draufsicht auf die Bahn, passend zum sichtbaren Teil der Karte (siehe fitView in app.js)
  function show() {
    const mid = move(course.ref, course.axis, course.length / 2);
    const view = camera.view?.enabled ? camera.view : { offsetX: 0, offsetY: 0 };
    const free = Math.max(200, Math.min(innerWidth + 2 * view.offsetX, innerHeight - 2 * view.offsetY));
    const perUnit = 2 * Math.tan(camera.fov * Math.PI / 360);          // sichtbare Hoehe je Abstand
    const d = (innerWidth <= 700 ? 1.6 : 1.35) * (course.length + 2 * OFFSET) * innerHeight / (perUnit * free);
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
    const marks = [c.ref, c.mark1, c.mark2, c.start, c.finish, c.pin, c.boat];
    const lines = [[c.start, c.mark1], [c.mark1, c.mark2], [c.mark2, c.ref], [c.pin, c.boat], [c.finishA, c.finishB]];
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
    const mid = move(ref, course.axis, course.length / 2);
    const next = { x: controls.target.x - (mid.x - ref.x), y: controls.target.y - (mid.y - ref.y) };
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
  for (const id of ['rClass', 'rBeats', 'rTarget', 'rBoats', 'rLine', 'rAxisAuto', 'rAxis', 'rLay']) {
    $(id).addEventListener('change', () => {
      if (id === 'rAxis') $('rAxisAuto').checked = false;      // von Hand gedreht: Bahn bleibt so liegen
      syncButtons();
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
