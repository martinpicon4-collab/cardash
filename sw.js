/* CarDash: service worker.
   Al publicar cambios, sube el número de VERSION para renovar la copia sin conexión. */
const VERSION = 'cardash-1.5.0';

const LOCAL_FILES = [
  './',
  './index.html',
  './manifest.json',
  './css/styles.css',
  './js/app.js',
  './js/config.js',
  './js/icons.js',
  './js/map.js',
  './js/mapview.js',
  './js/services.js',
  './js/shell.js',
  './js/spotify.js',
  './js/zona.js',
  './vendor/maplibre/maplibre-gl.css',
  './vendor/maplibre/maplibre-gl.mjs',
  './vendor/maplibre/maplibre-gl-worker.mjs',
  './assets/icon.svg',
  './assets/icon-180.png',
  './assets/icon-192.png',
  './assets/icon-512.png'
];

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(VERSION);
    await cache.addAll(LOCAL_FILES.map((url) => new Request(url, { cache: 'reload' })));
    /* Si el servidor aún entrega archivos de la versión anterior, la instalación falla y se reintenta más tarde. */
    const app = await (await cache.match('./js/app.js')).text();
    if (!app.includes(VERSION.replace('cardash-', 'CarDash '))) {
      await caches.delete(VERSION);
      throw new Error('La versión nueva todavía no está completa.');
    }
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

/* Archivos propios: primero la copia guardada, que siempre es de una sola versión. Así la app abre al instante con
   mala señal y no gasta datos. Las versiones nuevas llegan completas al instalarse este archivo. */
async function savedFirst(request) {
  const cache = await caches.open(VERSION);
  const hit = await cache.match(request, { ignoreSearch: true }) || (request.mode === 'navigate' ? await cache.match('./index.html') : undefined);
  return hit || fetch(request);
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  const scope = new URL(self.registration.scope);
  if (url.origin === scope.origin && url.pathname.startsWith(scope.pathname) && !url.pathname.includes('/data/')) {
    event.respondWith(savedFirst(request));
  }
  // El mapa descargado (data/) lo guarda js/zona.js. Clima, búsquedas y radios van directo a la red.
});
