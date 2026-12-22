/* CarDash: service worker.
   Al publicar cambios, sube el número de VERSION para renovar la copia sin conexión. */
const VERSION = 'cardash-1.1.3';

const LOCAL_FILES = [
  './',
  './index.html',
  './manifest.json',
  './css/styles.css',
  './js/app.js',
  './js/config.js',
  './js/icons.js',
  './js/map.js',
  './js/services.js',
  './js/shell.js',
  './js/spotify.js',
  './assets/icon.svg',
  './assets/icon-180.png',
  './assets/icon-192.png',
  './assets/icon-512.png'
];

const LEAFLET_FILES = [
  'https://unpkg.com/leaflet@1.9.4/dist/leaflet.css',
  'https://unpkg.com/leaflet@1.9.4/dist/leaflet.js'
];

const NETWORK_WAIT_MS = 4000;

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(VERSION);
    await cache.addAll(LOCAL_FILES.map((url) => new Request(url, { cache: 'reload' })));
    // Si el CDN falla, la app se instala igual y Leaflet se guarda en la siguiente carga.
    await Promise.allSettled(LEAFLET_FILES.map((url) => cache.add(new Request(url, { mode: 'cors' }))));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const names = await caches.keys();
    await Promise.all(names
      .filter((name) => name.startsWith('cardash-') && name !== VERSION)
      .map((name) => caches.delete(name)));
    await self.clients.claim();
  })());
});

/* Archivos propios: primero la red, para ver siempre la última versión publicada.
   Si no responde a tiempo, se usa la copia guardada. */
async function networkFirst(request) {
  const cache = await caches.open(VERSION);
  const fallback = () => cache.match(request, { ignoreSearch: true })
    .then((hit) => hit || (request.mode === 'navigate' ? cache.match('./index.html') : undefined));

  /* no-cache: GitHub Pages permite reutilizar copias de hasta 10 minutos y mezclaría versiones. */
  const fresh = request.mode === 'navigate' ? request : new Request(request, { cache: 'no-cache' });
  const fromNetwork = fetch(fresh).then((response) => {
    /* Las direcciones con parámetros (vuelta de Spotify) no se guardan. */
    if (response.ok && !new URL(request.url).search) cache.put(request, response.clone());
    return response;
  });
  fromNetwork.catch(() => undefined);

  const timeout = new Promise((resolve) => setTimeout(resolve, NETWORK_WAIT_MS, null));
  try {
    const first = await Promise.race([fromNetwork, timeout]);
    if (first) return first;
    return (await fallback()) || (await fromNetwork);
  } catch (error) {
    return (await fallback()) || Response.error();
  }
}

/* Leaflet tiene versión fija: si ya está guardado, no se vuelve a descargar. */
async function cacheFirst(request) {
  const cache = await caches.open(VERSION);
  const hit = await cache.match(request.url);
  if (hit) return hit;
  const response = await fetch(request);
  if (response.ok) cache.put(request.url, response.clone());
  return response;
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  if (LEAFLET_FILES.includes(request.url)) {
    event.respondWith(cacheFirst(request));
    return;
  }
  const url = new URL(request.url);
  const scope = new URL(self.registration.scope);
  if (url.origin === scope.origin && url.pathname.startsWith(scope.pathname)) {
    event.respondWith(networkFirst(request));
  }
  // Mapas, clima, búsquedas y radios van directo a la red y no se guardan aquí.
});
