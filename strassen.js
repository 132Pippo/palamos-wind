// Straßen und Bahnlinien, nur zur Orientierung (scripts/13_strassen.py). Kein Einfluss auf Rechnungen.
// Breiten sind bewusst uebertrieben: in der Uebersicht waere eine echte Strassenbreite unsichtbar.
import * as THREE from 'three';

const STYLE = [
  { half: 13, color: '#f6efdc' },   // 0 Haupt- und Fernstrassen
  { half: 9, color: '#f1e9d4' },    // 1 Landstrassen
  { half: 6, color: '#ebe3cf' },    // 2 Ortsstrassen
  { half: 3.5, color: '#cdb98f' },  // 3 Feldwege und Pfade
  { half: 4.5, color: '#58565a' },  // 4 Bahn
];

export async function initRoads({ world, site, meta, checkbox }) {
  const label = checkbox.closest('label');
  label.hidden = true;
  const response = await fetch(`data/${site.id}/roads.json`, { cache: 'no-cache' });
  if (!response.ok) return;
  const roads = await response.json();
  const limitX = (meta.width - 1) * meta.res / 2 * 0.9, limitY = (meta.height - 1) * meta.res / 2 * 0.9;   // im ausgeblendeten Rand nichts zeichnen
  const group = new THREE.Group();
  STYLE.forEach(({ half, color }, kind) => {
    const pos = [], index = [];
    for (const { k, p } of roads) {
      if (k !== kind) continue;
      let prev = false;
      p.forEach(([x, y, z], i) => {
        const inside = Math.abs(x) < limitX && Math.abs(y) < limitY;
        if (!inside) { prev = false; return; }
        const a = p[Math.max(0, i - 1)], b = p[Math.min(p.length - 1, i + 1)];
        const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, nx = -(b[1] - a[1]) / len, ny = (b[0] - a[0]) / len;
        for (const side of [-1, 1]) pos.push(x + nx * side * half, y + ny * side * half, Math.max(0, z) + 0.6);
        if (prev) { const n = pos.length / 3; index.push(n - 4, n - 3, n - 2, n - 3, n - 1, n - 2); }
        prev = true;
      });
    }
    if (!pos.length) return;
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geometry.setIndex(index);
    const mesh = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({
      color, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -3 - (4 - kind) * 0.2, polygonOffsetUnits: -3,
    }));
    group.add(mesh);
  });
  world.add(group);
  label.hidden = false;
  checkbox.onchange = () => { group.visible = checkbox.checked; };
}
