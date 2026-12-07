// Kurze Erklaerungen zu den Wettermodellen. Raster, Reichweite und Takt laut Open-Meteo-Dokumentation (Stand 12/2026).
// Die Hinweise je Revier stammen aus scripts/05_station_vergleich.py (Dez. 2025 bis Nov. 2026, Stationen an Land).
const MODELS = {
  dwd_icon_d2: ['Deutscher Wetterdienst', 'Fein (2 km), etwa 2 Tage voraus, neu alle 3 Stunden.', 'Bewährt für Deutschland und die Nachbarländer.'],
  meteoswiss_icon_ch1: ['MeteoSchweiz', 'Sehr fein (1 km), nur 33 Stunden voraus, neu alle 3 Stunden.', 'Für die Alpen gemacht, gut für enge Täler.'],
  italia_meteo_arpae_icon_2i: ['ItaliaMeteo und ARPAE', 'Fein (2 km), 3 Tage voraus, neu alle 12 Stunden.', 'Für Italien und das westliche Mittelmeer.'],
  meteofrance_arome_france_hd: ['Météo-France', 'Sehr fein (1,5 km), 2 Tage voraus, neu alle 3 Stunden.', 'Stark rund um Frankreich.'],
  dmi_harmonie_arome_europe: ['Dänischer Wetterdienst', 'Fein (2 km), 2 bis 3 Tage voraus, neu alle 3 Stunden.', 'Für Mittel- und Nordeuropa.'],
  knmi_harmonie_arome_europe: ['Niederländischer Wetterdienst', 'Mittelfein (5,5 km), 2 bis 3 Tage voraus, neu jede Stunde.', 'Europaausschnitt des HARMONIE-Modells.'],
  metno_nordic: ['Norwegischer Wetterdienst', 'Sehr fein (1 km), 2 bis 3 Tage voraus, neu jede Stunde.', 'Für Skandinavien, mit Messwerten nachkorrigiert.'],
  dwd_icon_eu: ['Deutscher Wetterdienst', 'Gröber (7 km), 5 Tage voraus, neu alle 3 Stunden.', 'Europamodell.'],
  icon_global: ['Deutscher Wetterdienst', 'Grob (13 km), gut 7 Tage voraus, neu alle 6 Stunden.', 'Weltmodell.'],
  ecmwf_ifs: ['Europäisches Wettervorhersagezentrum', 'Grob (9 km), bis 15 Tage voraus, neu alle 6 Stunden.', 'Sehr gut für die Wochenplanung.'],
  gfs_seamless: ['US-Wetterdienst', 'Grob (13 km), bis 16 Tage voraus, neu alle 6 Stunden.', 'Weit voraus nur als Tendenz lesen.'],
};

const AT_SITE = {
  duemmer: {
    dwd_icon_d2: 'Traf hier am besten, im Mittel 1,3 kn daneben.',
    meteofrance_arome_france_hd: 'Zeigte hier meist zu viel Wind, vor allem nachts.',
    dwd_icon_eu: 'Zeigte an Sommernachmittagen knapp 2 kn zu wenig.',
    icon_global: 'Zeigte an Sommernachmittagen gut 1,5 kn zu wenig.',
    dmi_harmonie_arome_europe: 'Zeigte an Sommernachmittagen knapp 2 kn zu wenig.',
  },
  palamos: {
    meteofrance_arome_france_hd: 'Traf hier die Richtung über das Jahr am besten.',
    dmi_harmonie_arome_europe: 'An Sommernachmittagen bei der Stärke näher dran als AROME.',
  },
};

const COMMON = 'Einzelne Böen, Dreher und Flauten unter Land sieht kein Wettermodell. Thermik erfassen die feinen Modelle nur halbwegs.';

// models: Liste aus der Konfiguration ({ id, name }); liefert die Boxen als HTML
export function modelBoxes(siteId, siteName, models) {
  const boxes = models.filter((m) => MODELS[m.id]).map((m) => {
    const [who, facts, text] = MODELS[m.id], here = AT_SITE[siteId]?.[m.id];
    return `<div class="mbox"><b>${m.name}</b> · ${who}<br>${facts} ${text}${here ? `<br><b>${siteName}:</b> ${here}` : ''}</div>`;
  });
  const compared = models.some((m) => AT_SITE[siteId]?.[m.id]);
  return `${boxes.join('')}<p class="mnote">${COMMON}${compared ? ' Revierhinweise: Vergleich mit Wetterstationen an Land, nicht auf dem Wasser.' : ''}</p>`;
}
