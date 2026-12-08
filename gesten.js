// Zwei Finger wie bei Google Maps: verdrehen = Karte drehen, auseinander/zusammen = zoomen,
// beide gemeinsam hoch oder runter = kippen. Ein Finger verschiebt (das macht OrbitControls).
import * as THREE from 'three';

export function initGestures({ dom, camera, controls }) {
  const fingers = new Map();
  let start = null, mode = null, last = null;
  const up = new THREE.Vector3(0, 0, 1);
  const ray = new THREE.Raycaster(), plane = new THREE.Plane(up, 0);

  const pair = () => {
    const [a, b] = [...fingers.values()];
    return { a, b, x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, size: Math.hypot(b.x - a.x, b.y - a.y), angle: Math.atan2(b.y - a.y, b.x - a.x) };
  };
  // Punkt der Karte (auf Hoehe des Drehpunkts) unter einer Bildschirmstelle
  const onMap = (x, y) => {
    const box = dom.getBoundingClientRect();
    ray.setFromCamera(new THREE.Vector2((x - box.left) / box.width * 2 - 1, 1 - (y - box.top) / box.height * 2), camera);
    plane.constant = -controls.target.z;
    const hit = ray.ray.intersectPlane(plane, new THREE.Vector3());
    return hit && hit.distanceTo(camera.position) < 80000 ? hit : null;
  };
  const apply = () => { camera.lookAt(controls.target); camera.updateMatrixWorld(); controls.update(); };

  function tilt(dy) {
    const offset = camera.position.clone().sub(controls.target), radius = offset.length();
    const polar = Math.acos(THREE.MathUtils.clamp(offset.z / radius, -1, 1));
    // Finger nach oben: flacher auf das Wasser schauen, wie bei Google Maps
    const next = THREE.MathUtils.clamp(polar - dy * 0.006, Math.max(0.001, controls.minPolarAngle), controls.maxPolarAngle);
    const flat = Math.hypot(offset.x, offset.y) || 1;
    camera.position.set(controls.target.x + offset.x / flat * Math.sin(next) * radius,
      controls.target.y + offset.y / flat * Math.sin(next) * radius, controls.target.z + Math.cos(next) * radius);
    apply();
  }

  // Zoomen und Drehen um die Stelle zwischen den Fingern; sie bleibt unter den Fingern
  function pinch(now) {
    const before = onMap(last.x, last.y);
    const turn = controls.enableRotate ? Math.atan2(Math.sin(now.angle - last.angle), Math.cos(now.angle - last.angle)) : 0;
    const distance = camera.position.distanceTo(controls.target);
    const scale = THREE.MathUtils.clamp(last.size / Math.max(1, now.size), controls.minDistance / distance, 60000 / distance);
    const centre = before ?? controls.target.clone();
    for (const p of [camera.position, controls.target]) p.sub(centre).applyAxisAngle(up, turn).multiplyScalar(scale).add(centre);
    apply();
    const after = onMap(now.x, now.y);
    if (before && after) {
      const shift = centre.clone().sub(after).setZ(0);
      camera.position.add(shift);
      controls.target.add(shift);
      apply();
    }
  }

  dom.addEventListener('pointerdown', (e) => {
    if (e.pointerType !== 'touch') return;
    if (e.isPrimary) fingers.clear();                       // neuer Griff: nichts Altes mitschleppen
    fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    start = last = null;
    mode = null;
    if (fingers.size === 2) start = last = structuredClone(pair());
  });
  addEventListener('pointermove', (e) => {
    const finger = fingers.get(e.pointerId);
    if (!finger) return;
    finger.x = e.clientX;
    finger.y = e.clientY;
    if (fingers.size !== 2 || !start || !controls.enabled) return;
    const now = pair();
    if (!mode) {                                            // erst nach ein paar Pixeln entscheiden
      const da = { x: now.a.x - start.a.x, y: now.a.y - start.a.y }, db = { x: now.b.x - start.b.x, y: now.b.y - start.b.y };
      const spread = Math.abs(now.size - start.size);
      const turned = Math.abs(Math.atan2(Math.sin(now.angle - start.angle), Math.cos(now.angle - start.angle))) * start.size / 2;
      const together = da.y * db.y > 0 && Math.abs(da.y) > Math.abs(da.x) && Math.abs(db.y) > Math.abs(db.x);
      if (together && Math.min(Math.abs(da.y), Math.abs(db.y)) > 12 && spread < 25 && turned < 20 && controls.enableRotate) mode = 'tilt';
      else if (spread > 18 || turned > 18 || Math.hypot(now.x - start.x, now.y - start.y) > 40) mode = 'pinch';
      else return;
      last = structuredClone(now);
      return;
    }
    if (mode === 'tilt') tilt(now.y - last.y); else pinch(now);
    last = structuredClone(now);
  });
  const lift = (e) => {
    if (!fingers.delete(e.pointerId)) return;
    start = last = null;
    mode = null;
  };
  addEventListener('pointerup', lift);
  addEventListener('pointercancel', lift);
}
