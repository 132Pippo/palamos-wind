// Abruf bei Open-Meteo mit Zwischenspeicher im Browser. Der kostenlose Dienst erlaubt nur eine begrenzte Zahl
// von Abrufen am Tag: eine Stunde lang wird nichts neu geholt, und wenn er ablehnt, gilt der letzte Stand.
const FRESH = 3600000;          // so lange ohne neuen Abruf
const OLDEST = 36 * 3600000;    // aeltere Staende werden nicht mehr gezeigt
const PREFIX = 'wetter:';

function read(url) {
  try {
    const saved = JSON.parse(localStorage.getItem(PREFIX + url));
    return saved && Date.now() - saved.at < OLDEST ? saved : null;
  } catch { return null; }
}

function store(url, json) {
  const text = JSON.stringify({ at: Date.now(), json });
  try { localStorage.setItem(PREFIX + url, text); } catch {
    try {                         // Speicher voll: alte Wetterstaende wegwerfen und noch einmal
      Object.keys(localStorage).filter((k) => k.startsWith(PREFIX)).forEach((k) => localStorage.removeItem(k));
      localStorage.setItem(PREFIX + url, text);
    } catch { /* ohne Zwischenspeicher */ }
  }
}

async function request(url) {
  for (let attempt = 1; ; attempt++) {
    let response = null, json = null;
    try {
      response = await fetch(url);
      json = await response.json();
    } catch { /* Netz weg oder keine lesbare Antwort */ }
    if (response?.ok && json && !json.error) return json;
    const reason = json?.reason ?? '';
    if (/daily/i.test(reason)) throw new Error('Tageslimit beim Wetterdienst Open-Meteo erreicht, neue Daten erst wieder in der Nacht.');
    const busy = !response || response.status >= 500 || response.status === 429;
    if (!busy || attempt === 4) throw new Error(`Der Wetterdienst antwortet nicht${response ? ` (HTTP ${response.status}${reason ? `: ${reason}` : ''})` : ''}.`);
    await new Promise((done) => setTimeout(done, 1500 * attempt));
  }
}

// Liefert { json, at (Zeit des Abrufs), problem (Text, wenn nur der alte Stand da ist) }.
// force: auch innerhalb der Stunde neu versuchen ("Neu laden")
export async function weather(url, force = false) {
  const saved = read(url);
  if (saved && !force && Date.now() - saved.at < FRESH) return { json: saved.json, at: saved.at, problem: '' };
  try {
    const json = await request(url);
    store(url, json);
    return { json, at: Date.now(), problem: '' };
  } catch (err) {
    if (saved) return { json: saved.json, at: saved.at, problem: err.message };
    throw err;
  }
}
