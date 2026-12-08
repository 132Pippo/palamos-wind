// Offline-Speicher. Mit Netz kommt immer die neue Fassung vom Server, ohne Netz (oder wenn er zu lange
// braucht) die zuletzt gespeicherte. Abrufe bei Wetter- und Messdiensten laufen nicht hierueber.
const CACHE = 'revier-1';
const PATIENCE = 3000;   // so lange warten, bevor der gespeicherte Stand genommen wird

const absolute = (path) => new URL(path, self.registration.scope).href;
const fresh = (url) => fetch(url, { cache: 'no-cache' });

async function list() {
  const url = absolute('data/offline.json'), cache = await caches.open(CACHE);
  try {
    const response = await fresh(url);
    if (response.ok) { await cache.put(url, response.clone()); return response.json(); }
  } catch { /* ohne Netz: gespeicherte Liste */ }
  return (await cache.match(url))?.json();
}

// Die Seiten selbst gleich beim ersten Besuch ablegen
self.addEventListener('install', (event) => event.waitUntil((async () => {
  const { app } = await list();
  const cache = await caches.open(CACHE);
  await Promise.all(Object.keys(app).map(async (path) => {
    const response = await fresh(absolute(path));
    if (!response.ok) throw new Error(`${path}: ${response.status}`);
    await cache.put(absolute(path), response);
  }));
  await self.skipWaiting();
})()));

self.addEventListener('activate', (event) => event.waitUntil((async () => {
  const old = (await caches.keys()).filter((name) => name.startsWith('revier-') && name !== CACHE);
  await Promise.all(old.map((name) => caches.delete(name)));
  await self.clients.claim();
})()));

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET' || !url.href.startsWith(self.registration.scope)) return;
  const key = url.origin + url.pathname;   // ?site=... aendert die Datei nicht
  const network = (async () => {
    const response = await fresh(url.href);
    if (response.ok) await (await caches.open(CACHE)).put(key, response.clone());
    return response;
  })();
  event.waitUntil(network.catch(() => {}));
  event.respondWith((async () => {
    const saved = await (await caches.open(CACHE)).match(key);
    if (!saved) return network;
    const late = new Promise((done) => setTimeout(done, PATIENCE, saved.clone()));
    return Promise.race([network.then((r) => (r.status < 500 ? r : saved), () => saved), late]);
  })());
});

// Ein Revier vollstaendig ablegen: nur holen, was fehlt oder sich geaendert hat
async function save(id) {
  const files = (await list())?.sites[id];
  if (!files) return false;
  const cache = await caches.open(CACHE);
  const note = absolute(`offline-stand/${id}`);
  const have = (await (await cache.match(note))?.json()) ?? {};
  let complete = true;
  for (const [path, version] of Object.entries(files)) {
    const url = absolute(path);
    if (have[path] === version && await cache.match(url)) continue;
    try {
      const response = await fresh(url);
      if (!response.ok) throw new Error(String(response.status));
      await cache.put(url, response);
      have[path] = version;
    } catch { complete = false; }
  }
  await cache.put(note, new Response(JSON.stringify(have)));
  return complete;
}

self.addEventListener('message', (event) => {
  const { revier } = event.data ?? {};
  if (revier) event.waitUntil(save(revier).then((ok) => event.source?.postMessage({ revier, ok })));
});
