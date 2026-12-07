import * as THREE from 'three';
import { OrbitControls } from './vendor/OrbitControls.js';
import { initWind } from './wind.js';
import { initCurrent } from './current.js';
import { initCourse } from './course.js';
import { initAreas } from './areas.js';
import { initRivers } from './fluesse.js';
import { initGestures } from './gesten.js';
import { initStation } from './stationmarke.js';

const $ = (id) => document.getElementById(id);
let base = 'data/';
const bin = async (file, Type) => {
  const r = await fetch(`${base}${file}`);
  if (!r.ok) throw new Error(`${file}: ${r.status}`);
  return new Type(await r.arrayBuffer());
};

// Tiefenfarben: flach = hell, tief = dunkel
const DEPTH = [[0, '#d9f6ee'], [2, '#a8e6df'], [5, '#74cfd8'], [10, '#49acd0'], [20, '#2c82bd'], [30, '#1f609f'], [50, '#17407a'], [80, '#0e2654']];
const LAND = [[0, '#e8dcb5'], [3, '#d6cf9f'], [40, '#bdbb85'], [120, '#a99e72'], [300, '#8f7f62']];
const LAND_LAKE = [[0, '#c5d29a'], [10, '#b1c183'], [50, '#a2a877'], [150, '#8f8a68']]; // Flachland: gruener
const LAKE_COLOR = '#5f9fc7';
// Gebirge: gruene Taeler, braune Haenge, grauer Fels, oben hell
const LAND_ALP = [[0, '#b9c78f'], [150, '#94a870'], [600, '#8a8a62'], [1100, '#93856a'], [1600, '#a8a29a'], [2200, '#e6e4e0']];

function ramp(stops, v) {
  if (v <= stops[0][0]) return new THREE.Color(stops[0][1]);
  for (let i = 1; i < stops.length; i++) {
    const [b, cb] = stops[i], [a, ca] = stops[i - 1];
    if (v <= b) return new THREE.Color(ca).lerp(new THREE.Color(cb), (v - a) / (b - a));
  }
  return new THREE.Color(stops.at(-1)[1]);
}

// Revier waehlen: Adresse (?site=...), sonst zuletzt benutzt, sonst das erste
function chooseSite(sites) {
  let saved = null;
  try { saved = localStorage.getItem('revier'); } catch { /* ohne Speicher weiter */ }
  const wanted = new URLSearchParams(location.search).get('site') || saved;
  return sites.find((s) => s.id === wanted) ?? sites[0];
}

async function main() {
  const { sites } = await (await fetch('data/sites.json', { cache: 'no-cache' })).json();
  const site = chooseSite(sites);
  base = `data/${site.id}/`;
  // Tasten statt Auswahlliste: funktionieren auf jedem Handy gleich
  for (const s of sites) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = s.name;
    button.title = s.label;
    button.setAttribute('aria-pressed', String(s.id === site.id));
    button.onclick = () => {
      if (s.id === site.id) return;
      try { localStorage.setItem('revier', s.id); } catch { /* egal */ }
      location.search = `?site=${s.id}`;
    };
    $('siteButtons').appendChild(button);
  }
  $('sources').innerHTML = [...site.attribution,
    'Gebäude: © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap-Mitwirkende</a> (ODbL).',
    'Wetter: <a href="https://open-meteo.com/" target="_blank" rel="noopener">Open-Meteo.com</a> (CC BY 4.0).',
    'Geländewirkung: eigene Rechnung mit OpenFOAM. 3D-Darstellung: <a href="vendor/LICENSE" target="_blank" rel="noopener">three.js (MIT)</a>.',
  ].join('<br>');
  document.title = `${site.name} – Revieranalyse 3D`;
  $('home').href = `./?site=${site.id}`;

  const meta = await (await fetch(`${base}meta.json`)).json();
  const [z, canopy, source, buildings] = await Promise.all([
    bin('terrain.bin', Float32Array), bin('canopy.bin', Float32Array), bin('source.bin', Uint8Array),
    (await fetch(`${base}buildings.json`)).json(),
  ]);
  const { width: W, height: H, res } = meta;
  const sizeX = (W - 1) * res, sizeY = (H - 1) * res;

  const renderer = new THREE.WebGLRenderer({ antialias: true, logarithmicDepthBuffer: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.setSize(innerWidth, innerHeight);
  document.body.appendChild(renderer.domElement);
  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#cfe0ee');
  const camera = new THREE.PerspectiveCamera(40, innerWidth / innerHeight, 5, 100000);
  camera.up.set(0, 0, 1);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.maxPolarAngle = Math.PI * 0.49;
  controls.zoomToCursor = true;     // dorthin zoomen, wo der Zeiger ist
  controls.minDistance = 80;
  // Wie bei Google Maps: links bzw. ein Finger verschiebt; Mausrad gedrueckt, rechts oder Umschalt+links dreht und kippt
  controls.mouseButtons = { LEFT: THREE.MOUSE.PAN, MIDDLE: THREE.MOUSE.ROTATE, RIGHT: THREE.MOUSE.ROTATE };
  controls.touches = { ONE: THREE.TOUCH.PAN, TWO: null };      // zwei Finger: siehe gesten.js
  controls.screenSpacePanning = false;                          // ueber die Karte schieben, nicht in die Luft
  initGestures({ dom: renderer.domElement, camera, controls });
  controls.keyPanSpeed = 40;
  controls.listenToKeyEvents(window);
  // Pfeiltasten in Reglern und Auswahllisten sollen nicht zusaetzlich die Karte verschieben
  document.querySelectorAll('.panel').forEach((el) => el.addEventListener('keydown', (e) => e.stopPropagation()));
  addEventListener('contextmenu', (e) => e.preventDefault());
  scene.add(new THREE.HemisphereLight('#ffffff', '#6b6455', 1.6));
  const sun = new THREE.DirectionalLight('#ffffff', 1.8);
  sun.position.set(-1, 1, 1.2); // Licht aus Nordwest, wie bei Karten ueblich
  scene.add(sun);

  // Alles, was ueberhoeht wird, haengt an dieser Gruppe
  const world = new THREE.Group();
  scene.add(world);

  // Gelaendenetz; Zeile 0 der Daten ist der Norden
  const geo = new THREE.PlaneGeometry(sizeX, sizeY, W - 1, H - 1);
  const pos = geo.attributes.position;
  const colors = new Float32Array(W * H * 3);
  const elev = new Float32Array(W * H);
  const coarse = new Float32Array(W * H);
  const green = new THREE.Color('#4f7d45');
  for (let i = 0; i < W * H; i++) {
    elev[i] = z[i];
    coarse[i] = source[i] === 2 ? 1 : 0;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.setAttribute('elev', new THREE.BufferAttribute(elev, 1));
  geo.setAttribute('coarse', new THREE.BufferAttribute(coarse, 1));

  const uniforms = { uContours: { value: meta.hasDepth ? 1 : 0 }, uQuality: { value: 0 } };
  if (!meta.hasDepth) { // See ohne Tiefendaten: keine Tiefenlinien, keine Datenguete-Markierung
    for (const id of ['contours', 'quality']) $(id).closest('label').hidden = true;
  }
  const material = new THREE.MeshLambertMaterial({ vertexColors: true });
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = 'attribute float elev; attribute float coarse; varying float vElev; varying float vCoarse;\n' +
      shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n vElev = elev; vCoarse = coarse;');
    shader.fragmentShader = 'uniform float uContours; uniform float uQuality; varying float vElev; varying float vCoarse;\n' +
      shader.fragmentShader.replace('#include <color_fragment>', `#include <color_fragment>
        if (vElev < -0.5 && uContours > 0.5) {
          float f = vElev / 5.0;
          float line = 1.0 - smoothstep(0.0, 1.2, abs(fract(f - 0.5) - 0.5) / max(fwidth(f), 1e-5));
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.01, 0.04, 0.10), line * 0.55);
        }
        if (uQuality > 0.5 && vCoarse > 0.5) {
          float stripe = step(0.5, fract((gl_FragCoord.x + gl_FragCoord.y) / 10.0));
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.8, 0.35, 0.05), 0.25 + 0.35 * stripe);
        }`);
  };
  world.add(new THREE.Mesh(geo, material));
  const terrain = world.children[0];

  function applySurface(withCanopy) {
    for (let i = 0; i < W * H; i++) {
      const h = z[i], veg = withCanopy ? canopy[i] : 0;
      pos.setZ(i, h + veg);
      const c = h < 0 ? (meta.hasDepth ? ramp(DEPTH, -h) : new THREE.Color(LAKE_COLOR))
        : ramp(meta.zmax > 600 ? LAND_ALP : meta.waterKind === 'lake' ? LAND_LAKE : LAND, h);
      if (veg > 1.5) c.lerp(green, Math.min(0.9, 0.45 + veg / 25));
      c.toArray(colors, i * 3);
    }
    pos.needsUpdate = true;
    geo.attributes.color.needsUpdate = true;
    geo.computeVertexNormals();
    geo.computeBoundingSphere();
  }
  applySurface(true);

  // Gebaeude als Prismen in einem gemeinsamen Netz
  const verts = [];
  for (const { p, base, h } of buildings) {
    const ring = p.map(([x, y]) => new THREE.Vector2(x, y));
    if (THREE.ShapeUtils.isClockWise(ring)) ring.reverse();
    const top = base + h;
    for (const [a, b, c] of THREE.ShapeUtils.triangulateShape(ring, [])) {
      for (const k of [a, b, c]) verts.push(ring[k].x, ring[k].y, top);
    }
    ring.forEach((a, i) => {
      const b = ring[(i + 1) % ring.length];
      verts.push(a.x, a.y, base, b.x, b.y, base, b.x, b.y, top, a.x, a.y, base, b.x, b.y, top, a.x, a.y, top);
    });
  }
  const bGeo = new THREE.BufferGeometry();
  bGeo.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
  bGeo.computeVertexNormals();
  const houses = new THREE.Mesh(bGeo, new THREE.MeshLambertMaterial({ color: '#d9d2cc', side: THREE.DoubleSide, flatShading: true }));
  world.add(houses);

  const water = new THREE.Mesh(new THREE.PlaneGeometry(sizeX, sizeY),
    new THREE.MeshBasicMaterial({ color: '#4aa3d8', transparent: true, opacity: 0.28, depthWrite: false }));
  water.visible = false;
  world.add(water);

  const setExag = (v) => { world.scale.z = v; $('exVal').textContent = `${v}×`; };
  $('exag').oninput = (e) => setExag(+e.target.value);
  if (site.exaggeration) $('exag').value = site.exaggeration;     // Bergreviere brauchen weniger
  setExag(+$('exag').value);
  $('contours').onchange = (e) => { uniforms.uContours.value = +e.target.checked; };
  $('quality').onchange = (e) => { uniforms.uQuality.value = +e.target.checked; };
  $('water').onchange = (e) => { water.visible = e.target.checked; };
  $('buildings').onchange = (e) => { houses.visible = e.target.checked; };
  $('canopy').onchange = (e) => applySurface(e.target.checked);

  // Dreh- und Schiebepunkt auf das Gelaende legen, auf das man gerade schaut. Sonst richtet sich das Tempo
  // beim Verschieben nach einem Punkt in der Kartenmitte, und herangezoomt kommt man kaum vom Fleck.
  const groundAt = (x, y) => {
    const col = Math.round(x / res + (W - 1) / 2), row = Math.round((H - 1) / 2 - y / res);
    return col < 0 || row < 0 || col >= W || row >= H ? 0 : Math.max(0, z[row * W + col]) * world.scale.z;
  };
  const gaze = new THREE.Vector3(), probe = new THREE.Vector3();
  function anchor() {
    if (!controls.enableRotate) return;               // beim Versetzen der Bahn haengt die Bahn am Drehpunkt
    camera.getWorldDirection(gaze);
    if (gaze.z > -0.02) return;                       // flach zum Horizont: so lassen
    const far = Math.min((camera.position.z + 50) / -gaze.z, 80000);
    for (let r = 20; r <= far; r += Math.max(15, r * 0.01)) {   // Strahl entlang der Blickrichtung abschreiten
      probe.copy(camera.position).addScaledVector(gaze, r);
      if (probe.z <= groundAt(probe.x, probe.y)) {
        if (r >= controls.minDistance) controls.target.copy(probe);   // liegt auf der Blickachse: Bild bleibt gleich
        return;
      }
    }
  }
  controls.addEventListener('start', anchor);
  controls.addEventListener('end', anchor);

  const view = (top) => {
    controls.target.set(0, 0, 0);
    const d = Math.max(sizeX / Math.max(camera.aspect, 0.95), sizeY) * 1.45; // im Hochformat Raender anschneiden
    if (top) camera.position.set(0, -1, d);
    else camera.position.set(0, -d * 0.8, d * 0.6);
    controls.update();
  };
  $('top').onclick = () => view(true);
  $('persp').onclick = () => view(false);
  view(false);

  $('legend').hidden = !meta.hasDepth;
  $('legend').innerHTML = '<b>Tiefe (m)</b>' + DEPTH.filter(([d]) => d <= Math.max(5, -meta.zmin) * 1.4)
    .map(([d, c]) => `<span><span class="sw" style="background:${c}"></span>${d}</span>`).join('');

  let wind = null, current = null, layer = 'wind';
  // Karte zeigt entweder Wind oder Stroemung; in "Bahn" und "Karte" bleibt, was zuletzt zu sehen war
  function showLayer(name) {
    layer = name;
    const sea = name === 'current';
    wind?.setVisible(!sea);
    current?.setVisible(sea);
  }

  // ---- vier Themen: immer nur eines offen
  const dock = $('dock'), phone = matchMedia('(max-width: 700px)');
  let tab = 'wind', courseOffered = false;
  const setSheet = (state) => { dock.classList.remove('s-peek', 's-half', 's-full'); dock.classList.add(`s-${state}`); };
  const sheet = () => ['peek', 'half', 'full'].find((s) => dock.classList.contains(`s-${s}`));
  function showTab(name) {
    if (name === tab) { if (phone.matches) setSheet(sheet() === 'peek' ? 'half' : 'peek'); return; }
    tab = name;
    for (const b of $('tabs').children) b.setAttribute('aria-pressed', String(b.dataset.tab === name));
    for (const p of document.querySelectorAll('[data-pane]')) p.hidden = p.dataset.pane !== name;
    $('body').scrollTop = 0;
    if (sheet() === 'peek' && name === 'map') setSheet('half');
    if (name === 'wind' || name === 'current') showLayer(name);
    if (name !== 'course') course?.stopMoving();
    else if (!courseOffered && course) { courseOffered = true; if (!$('rShow').checked) $('rShow').click(); }
  }
  for (const b of $('tabs').children) b.onclick = () => showTab(b.dataset.tab);

  // Blatt am Handy: am Griff hoch- und runterziehen oder antippen
  let gripY = null;
  $('grip').addEventListener('pointerdown', (e) => { gripY = e.clientY; $('grip').setPointerCapture(e.pointerId); });
  $('grip').addEventListener('pointerup', (e) => {
    if (gripY === null) return;
    const dy = e.clientY - gripY, order = ['peek', 'half', 'full'], i = order.indexOf(sheet());
    gripY = null;
    if (Math.abs(dy) < 25) setSheet(i === 1 ? 'peek' : 'half');
    else setSheet(order[Math.max(0, Math.min(2, i + (dy < 0 ? 1 : -1) * (Math.abs(dy) > 250 ? 2 : 1)))]);
  });

  // Blickmitte in den sichtbaren Teil der Karte ruecken (neben der Leiste bzw. ueber dem Blatt)
  function fitView() {
    camera.aspect = innerWidth / innerHeight;
    const box = dock.getBoundingClientRect();
    const left = phone.matches ? 0 : box.right;
    const bottom = phone.matches ? Math.min(innerHeight - box.top, innerHeight * 0.55) : 0;
    camera.setViewOffset(innerWidth, innerHeight, -left / 2, bottom / 2, innerWidth, innerHeight);
    camera.updateProjectionMatrix();
  }
  new ResizeObserver(fitView).observe(dock);
  fitView();
  initAreas({ scene, meta, site });
  initRivers({ world, site }).catch((e) => console.error(e));
  initStation({ scene, world, meta, z, site }).catch((e) => console.error(e));
  let course = null;
  const windReady = initWind({ world, meta, z, canopy, site }).then((w) => { wind = w; wind.setVisible(layer === 'wind'); }).catch((e) => console.error(e));
  const currentReady = initCurrent({ world, meta, z, site }).then((c) => { current = c; $('tabCurrent').hidden = !c; }).catch((e) => console.error(e));
  initCourse({ scene, camera, dom: renderer.domElement, controls, meta, z, site, getWind: () => wind, getCurrent: () => current })
    .then(async (c) => {
      course = c;
      await Promise.all([windReady, currentReady]);
      // Zeitregler oder Modellwechsel: Stroemung auf denselben Zeitpunkt, Bahn neu auslegen
      wind?.onUpdate(() => { current?.setTime(wind.time()); course.update(); });
      current?.setTime(wind?.time() ?? null);
      current?.onUpdate(() => course.update());
      course.update();                             // falls die Bahn schon vor den Wetterdaten angehakt wurde
      if (tab === 'course' && !courseOffered) { courseOffered = true; if (!$('rShow').checked) $('rShow').click(); }
    }).catch((e) => console.error(e));

  // Klick (ohne Ziehen) liest Tiefe bzw. Hoehe ab
  const ray = new THREE.Raycaster();
  const marker = new THREE.Mesh(new THREE.SphereGeometry(35), new THREE.MeshBasicMaterial({ color: '#e74c3c' }));
  marker.visible = false;
  scene.add(marker);
  let down = null;
  renderer.domElement.addEventListener('pointerdown', (e) => { down = e.isPrimary ? [e.clientX, e.clientY] : null; });
  renderer.domElement.addEventListener('pointerup', (e) => {
    if (!down || e.button !== 0 || Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 4) return;
    ray.setFromCamera(new THREE.Vector2(e.clientX / innerWidth * 2 - 1, 1 - e.clientY / innerHeight * 2), camera);
    scene.updateMatrixWorld();
    let hit = ray.intersectObject(terrain)[0];
    if (!hit && layer === 'current' && current) { // Radarflaeche oestlich des Modells
      const point = ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 0, 1), 0), new THREE.Vector3());
      if (point && point.x > sizeX / 2 && point.x < current.eastEnd && Math.abs(point.y) < sizeY / 2) current.pick(point);
      return;
    }
    if (!hit) return;
    marker.position.copy(hit.point);
    marker.visible = true;
    // In "Bahn" zaehlt der angetippte Punkt fuer die Segelhinweise
    const tip = tab === 'course' ? course?.describe(hit.point) : null;
    if (tip) { $('info').classList.add('filled'); $('info').innerHTML = `${tip}<br><small>antippen zum Schließen</small>`; return; }
    if (layer === 'wind') wind?.pick(hit.point); else current?.pick(hit.point);
    const col = Math.round((hit.point.x + sizeX / 2) / res), row = Math.round((sizeY / 2 - hit.point.y) / res);
    const i = row * W + col, u = col / (W - 1), v = row / (H - 1);
    const mix = (k) => {
      const { nw, ne, sw, se } = meta.corners;
      return (nw[k] * (1 - u) + ne[k] * u) * (1 - v) + (sw[k] * (1 - u) + se[k] * u) * v;
    };
    const what = z[i] < 0 ? (meta.hasDepth ? `Wassertiefe <b>${(-z[i]).toFixed(1)} m</b>` : '<b>Wasserfläche</b> (Tiefe nicht modelliert)')
      : `Höhe <b>${z[i].toFixed(1)} m</b>${meta.waterKind === 'lake' ? ' über dem Seespiegel' : ''}`;
    const veg = canopy[i] > 1.5 ? `<br>Bewuchs ca. ${canopy[i].toFixed(0)} m hoch` : '';
    // Wind an der angetippten Stelle, genau wie in der gewaehlten Ansicht
    const air = layer === 'wind' && z[i] < 0 && wind?.ready() ? wind.at(hit.point.x, hit.point.y) : null;
    const blow = air ? `Wind <b>${air.speed.toFixed(1).replace('.', ',')} kn</b> aus ${Math.round((air.dir + 360) % 360)}°<br>` : '';
    $('info').classList.add('filled');
    $('info').innerHTML = `${blow}${what}${veg}<br>${mix(1).toFixed(5)}° N, ${mix(0).toFixed(5)}° O<br><small>Quelle: ${meta.sources[source[i]]}</small>`;
  });

  $('info').onclick = () => { $('info').classList.remove('filled'); marker.visible = false; }; // antippen schliesst
  addEventListener('resize', () => {
    fitView();
    renderer.setSize(innerWidth, innerHeight);
  });
  renderer.setAnimationLoop(() => {
    controls.update();
    camera.position.z = Math.max(camera.position.z, groundAt(camera.position.x, camera.position.y) + 40); // nicht in Berge hinein
    $('needle').setAttribute('transform', `rotate(${controls.getAzimuthalAngle() * 180 / Math.PI})`);
    renderer.render(scene, camera);
  });
  window.revier = { meta, camera, controls }; // zum Pruefen in der Konsole
}

main().catch((err) => {
  $('wHead').textContent = 'Fehler beim Laden';
  $('info').textContent = err.message;
  console.error(err);
});
