// Bahngebiete eines Reviers als beschriftete Kreise auf dem Wasser (ungefaehre Lage, nur zur Orientierung)
import * as THREE from 'three';

export function initAreas({ scene, meta, site }) {
  if (!site.race_areas) return;
  const { width: W, height: H, res, corners: { nw, ne, sw } } = meta;
  const sizeX = (W - 1) * res, sizeY = (H - 1) * res;
  // Geografische Lage -> Kartenkoordinaten; das Kartenraster ist leicht gegen Norden verdreht
  const a = ne[0] - nw[0], b = sw[0] - nw[0], c = ne[1] - nw[1], d = sw[1] - nw[1], det = a * d - b * c;
  const local = (lon, lat) => {
    const u = (d * (lon - nw[0]) - b * (lat - nw[1])) / det, v = (a * (lat - nw[1]) - c * (lon - nw[0])) / det;
    return [(u - 0.5) * sizeX, (0.5 - v) * sizeY];
  };
  const group = new THREE.Group();
  const flat = (geometry, color, opacity, x, y, order) => {
    const mesh = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ color, transparent: true, opacity, depthTest: false, depthWrite: false }));
    mesh.position.set(x, y, 18);
    mesh.renderOrder = order;
    group.add(mesh);
  };
  for (const area of site.race_areas.list) {
    const [x, y] = local(area.lon, area.lat), r = area.radius;
    flat(new THREE.CircleGeometry(r, 72), area.color, 0.16, x, y, 8);
    flat(new THREE.RingGeometry(r - 60, r, 72), area.color, 0.95, x, y, 9);
    flat(new THREE.RingGeometry(r, r + 30, 72), '#ffffff', 0.7, x, y, 10); // heller Saum, sonst verschwinden dunkle Farben im Wasser
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 64;
    const g = canvas.getContext('2d');
    g.fillStyle = area.color; g.beginPath(); g.arc(32, 32, 28, 0, 2 * Math.PI); g.fill();
    g.lineWidth = 3; g.strokeStyle = '#fff'; g.stroke();
    g.fillStyle = '#fff'; g.font = '700 34px system-ui'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(area.name, 32, 35);
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    const label = new THREE.Sprite(new THREE.SpriteMaterial({ map: texture, depthTest: false, sizeAttenuation: false }));
    label.scale.set(0.028, 0.028, 1);
    label.position.set(x, y, 20);
    label.renderOrder = 12;
    group.add(label);
  }
  scene.add(group);
  const box = document.getElementById('areas');
  box.closest('label').hidden = false;
  document.getElementById('areasNote').textContent = site.race_areas.note;
  box.onchange = () => { group.visible = box.checked; document.getElementById('areasNote').hidden = !box.checked; };
}
