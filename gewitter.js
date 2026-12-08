// Gewitter und Regen aus den Wettermodellen.
// Gewitter: das Modell meldet selbst eines (Wettercode ab 95), oder viel Energie in der Luft (CAPE) trifft auf Regen.
// AROME liefert keinen Wettercode, dort zaehlt nur die zweite Regel.
const CAPE = 800;       // J/kg
const SHOWER = 0.5;     // mm/h
export const WET = 0.1; // mm/h, ab hier gilt es als Regen

export const storm = (m, i) => m.code[i] >= 95 || (m.cape[i] >= CAPE && m.rain[i] >= SHOWER);

// Eine Zeile fuer alle gezeigten Modelle zur Stunde i
export function summary(list, i) {
  const have = list.filter((m) => m.rain[i] != null || m.cloud[i] != null);
  const wet = have.filter((m) => m.rain[i] >= WET);
  const clouds = have.map((m) => m.cloud[i]).filter((c) => c != null);
  return {
    models: have.length,
    storms: have.filter((m) => storm(m, i)).length,
    wet: wet.length,
    // Regen erst, wenn mindestens jedes dritte Modell ihn sieht; sonst "vereinzelt"
    likely: wet.length > 0 && wet.length * 3 >= have.length,
    rain: wet.length ? wet.reduce((s, m) => s + m.rain[i], 0) / wet.length : 0,
    cloud: clouds.length ? clouds.reduce((s, c) => s + c, 0) / clouds.length : null,
  };
}

// [14, 15, 16, 19] -> "14–16, 19 Uhr"
function spans(hours) {
  const out = [];
  for (const h of hours) {
    if (out.length && h === out.at(-1)[1] + 1) out.at(-1)[1] = h; else out.push([h, h]);
  }
  return `${out.map(([a, b]) => (a === b ? `${a}` : `${a}–${b}`)).join(', ')} Uhr`;
}

// Hinweis fuer einen Tag. hours: [{ i, hour }] des Tages. Liefert null, wenn nichts zu melden ist
export function dayWarning(list, hours) {
  const all = hours.map(({ i, hour }) => ({ hour, ...summary(list, i) }));
  const thunder = all.filter((s) => s.storms);
  if (thunder.length) {
    const most = Math.max(...thunder.map((s) => s.storms)), of = Math.max(...thunder.map((s) => s.models));
    return { storm: true, text: `⚡ Gewitter möglich ${spans(thunder.map((s) => s.hour))} (${most} von ${of} Modellen)` };
  }
  const rain = all.filter((s) => s.likely);
  if (!rain.length) return null;
  const max = Math.max(...rain.map((s) => s.rain));
  return { storm: false, text: `☔ Regen ${spans(rain.map((s) => s.hour))}, bis ${max < 10 ? max.toFixed(1).replace('.', ',') : Math.round(max)} mm/h` };
}
