// Flusslaeufe, nur zur Orientierung (scripts/07_fluesse.py). Kein Einfluss auf Rechnungen
import * as THREE from 'three';

export async function initRivers({ world, site }) {
  if (!site.rivers) return;
  const response = await fetch(`data/${site.id}/rivers.json`, { cache: 'no-cache' });
  if (!response.ok) return;
  const rivers = await response.json();
  const pos = [], index = [];
  for (const { name, p } of rivers) {
    const half = name === 'Pissing' ? 6 : 11;
    p.forEach(([x, y, z], i) => {
      const a = p[Math.max(0, i - 1)], b = p[Math.min(p.length - 1, i + 1)];
      const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, nx = -(b[1] - a[1]) / len, ny = (b[0] - a[0]) / len;
      for (const side of [-1, 1]) pos.push(x + nx * side * half, y + ny * side * half, Math.max(0, z) + 0.8);
      if (i) { const n = pos.length / 3; index.push(n - 4, n - 3, n - 2, n - 3, n - 1, n - 2); }
    });
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geometry.setIndex(index);
  // polygonOffset: der Lauf soll nicht im Gelaende flimmern
  const mesh = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ color: '#2f6fb0', side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 }));
  world.add(mesh);
  return mesh;
}
