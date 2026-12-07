// Windfarben (Knoten) nach der Vorlage des Nutzers; dieselben in Uebersicht und 3D-Karte
export const WIND = [[0, [62, 88, 150]], [1, [62, 148, 150]], [3, [42, 127, 132]], [7, [111, 227, 164]], [10, [84, 214, 42]], [15, [48, 214, 40]],
  [21, [236, 227, 28]], [27, [213, 78, 40]], [35, [169, 62, 90]], [42, [137, 50, 120]], [50, [105, 37, 148]], [65, [0, 0, 255]]];

// Farbe [r, g, b] zwischen den Stuetzstellen einer Skala
export function blend(stops, v) {
  const i = stops.findIndex(([s]) => s >= v);
  if (i === 0) return stops[0][1];
  if (i < 0) return stops.at(-1)[1];
  const [a, ca] = stops[i - 1], [b, cb] = stops[i], f = (v - a) / (b - a);
  return ca.map((c, k) => Math.round(c + f * (cb[k] - c)));
}
