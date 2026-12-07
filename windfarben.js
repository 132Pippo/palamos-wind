// Windfarben (Knoten), dieselben in Uebersicht und 3D-Karte: etwa alle 3 bis 5 kn ein eigener Farbton,
// von kuehl nach warm: hellblau, tuerkis (8), gruen (11), gelb (14), orange (18), rot (23), violett (28+)
export const WIND = [[0, [225, 232, 240]], [5, [140, 200, 240]], [8, [50, 180, 200]], [11, [60, 190, 80]], [14, [240, 225, 40]],
  [18, [245, 150, 30]], [23, [220, 50, 40]], [28, [160, 40, 110]], [35, [110, 40, 150]], [65, [40, 20, 90]]];

// Farbe [r, g, b] zwischen den Stuetzstellen einer Skala
export function blend(stops, v) {
  const i = stops.findIndex(([s]) => s >= v);
  if (i === 0) return stops[0][1];
  if (i < 0) return stops.at(-1)[1];
  const [a, ca] = stops[i - 1], [b, cb] = stops[i], f = (v - a) / (b - a);
  return ca.map((c, k) => Math.round(c + f * (cb[k] - c)));
}
