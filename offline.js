// Meldet den Offline-Speicher an und legt das geoeffnete Revier vollstaendig ab (Karte und Rechnungen).
export async function keepOffline(siteId, done = () => {}) {
  if (!('serviceWorker' in navigator)) return;
  try {
    navigator.serviceWorker.addEventListener('message', (e) => { if (e.data?.revier === siteId) done(e.data.ok); });
    navigator.serviceWorker.startMessages();
    await navigator.serviceWorker.register('sw.js');
    const { active } = await navigator.serviceWorker.ready;
    active.postMessage({ revier: siteId });
    navigator.storage?.persist?.().catch(() => {});   // Browser bitten, den Speicher nicht zu raeumen
  } catch { /* ohne Offline-Speicher weiter */ }
}
