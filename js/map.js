/* CarDash: GPS en vivo, viaje, ruta activa y mapa Leaflet. */

import { bus, store, settings } from './config.js';
import { getRoute, haversine } from './services.js';
import { symbol } from './icons.js';

/* ---------- Unidades ---------- */
export const speedIn = (kmh) => Math.round(settings().unit === 'mph' ? kmh / 1.609344 : kmh);

export function formatDistance(meters) {
  const mph = settings().unit === 'mph';
  const big = mph ? meters / 1609.344 : meters / 1000;
  if (big < (mph ? 0.19 : 1)) {
    const small = mph ? meters * 3.28084 : meters;
    const step = small > 100 ? 50 : 10;
    return `${Math.round(small / step) * step} ${mph ? 'pies' : 'm'}`;
  }
  return `${big.toFixed(big < 10 ? 1 : 0).replace('.', ',')} ${mph ? 'mi' : 'km'}`;
}

export function formatDuration(seconds) {
  const minutes = Math.max(0, Math.round(seconds / 60));
  return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, '0')} min`;
}

/* ---------- GPS ---------- */
/* Detenido, el iPhone puede espaciar las lecturas; en marcha, 15 s sin datos es señal perdida. */
const staleAfter = (position) => (position.speed > 5 ? 15000 : 60000);

export const gps = {
  state: 'off', // off · search · fix · denied
  position: null, // {lat, lon, accuracy, speed (km/h o null), heading, at}

  start() {
    if (watchId !== null) return;
    if (!('geolocation' in navigator) || !window.isSecureContext) {
      setGps('denied');
      return;
    }
    setGps('search');
    watchId = navigator.geolocation.watchPosition(onPosition, onGpsError, { enableHighAccuracy: true, maximumAge: 1000, timeout: 30000 });
  },

  restart() {
    if (watchId !== null) navigator.geolocation.clearWatch(watchId);
    watchId = null;
    gps.start();
  },

  /* Última posición conocida, aunque el GPS todavía no tenga señal. */
  get last() { return gps.position || store.get('lastPosition'); },
  get speed() { return gps.state === 'fix' && gps.position ? gps.position.speed : null; }
};

let watchId = null;
let lastSaved = 0;

function setGps(state) {
  if (gps.state === state) return;
  gps.state = state;
  bus.emit('gps-state', state);
}

function onPosition({ coords, timestamp }) {
  const previous = gps.position;
  const position = {
    lat: coords.latitude,
    lon: coords.longitude,
    accuracy: coords.accuracy,
    speed: Number.isFinite(coords.speed) && coords.speed >= 0 ? coords.speed * 3.6 : null,
    heading: Number.isFinite(coords.heading) && coords.heading >= 0 ? coords.heading : null,
    at: timestamp || Date.now()
  };

  /* Si el iPhone no informa velocidad, se calcula entre dos lecturas precisas. */
  if (position.speed === null && previous) {
    const seconds = (position.at - previous.at) / 1000;
    const meters = haversine(previous, position);
    if (seconds >= 0.8 && seconds <= 10 && Math.max(position.accuracy, previous.accuracy) <= 25) {
      const noise = meters < Math.max(3, position.accuracy * 0.4);
      const derived = (meters / seconds) * 3.6;
      if (noise) position.speed = 0;
      else if (derived <= 200) position.speed = derived; // un valor mayor es un salto del GPS
    }
  }
  if (position.heading === null && previous && (position.speed || 0) < 5) position.heading = previous.heading;

  gps.position = position;
  setGps('fix');
  trackTrip(position);
  trackRoute(position);
  if (Date.now() - lastSaved > 30000) {
    lastSaved = Date.now();
    store.set('lastPosition', { lat: position.lat, lon: position.lon });
  }
  bus.emit('gps', position);
}

function onGpsError(error) {
  setGps(error.code === 1 ? 'denied' : 'search');
}

setInterval(() => {
  if (gps.state === 'fix' && Date.now() - gps.position.at > staleAfter(gps.position)) setGps('search');
}, 3000);

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') {
    if (watchId !== null) gps.restart(); // iOS puede congelar la lectura al salir de la app
  } else {
    saveTrip();
  }
});

/* ---------- Viaje ---------- */
const TRIP_GAP_MS = 3 * 3600 * 1000;
const newTrip = () => ({ startedAt: Date.now(), updatedAt: Date.now(), distance: 0, movingMs: 0, maxSpeed: 0 });

let trip = store.get('trip');
/* Tras 3 horas sin uso empieza un viaje nuevo; antes de eso, continúa el mismo. */
if (!trip || ![trip.startedAt, trip.updatedAt, trip.distance, trip.movingMs, trip.maxSpeed].every(Number.isFinite)
  || Date.now() - trip.updatedAt > TRIP_GAP_MS) trip = newTrip();
let anchor = null;
let tripSaved = 0;

function saveTrip() {
  tripSaved = Date.now();
  store.set('trip', trip);
}

function trackTrip(position) {
  if (position.accuracy > 40) return;
  trip.updatedAt = Date.now();
  if (position.speed !== null && position.speed <= 250) trip.maxSpeed = Math.max(trip.maxSpeed, position.speed);
  if (!anchor) {
    anchor = position;
    return;
  }
  const meters = haversine(anchor, position);
  const ms = position.at - anchor.at;
  /* Los saltos menores que el error del GPS no cuentan como avance. */
  if (meters < Math.max(8, position.accuracy * 0.6)) {
    if (ms > 20000 && meters < 8) anchor = { ...anchor, at: position.at };
    return;
  }
  if (ms > 0 && (meters / ms) * 3600 <= 250) {
    trip.distance += meters;
    trip.movingMs += ms;
  }
  anchor = position;
  if (Date.now() - tripSaved > 10000) saveTrip();
}

export const tripStats = () => ({
  distance: trip.distance,
  seconds: (Date.now() - trip.startedAt) / 1000,
  average: trip.movingMs > 5000 ? (trip.distance / trip.movingMs) * 3600 : 0,
  max: trip.maxSpeed
});

export function resetTrip() {
  trip = newTrip();
  anchor = gps.position;
  saveTrip();
  bus.emit('trip');
}

/* ---------- Ruta activa ---------- */
const OFF_ROUTE_M = 60;
const ARRIVE_M = 35;

export const nav = {
  destination: null,
  route: null,
  state: 'idle', // idle · preview · loading · active · error
  error: '',
  progress: null, // {step, toManeuver, remaining, seconds, arrival}

  choose(place) {
    Object.assign(nav, { destination: place, route: null, state: 'preview', error: '', progress: null });
    bus.emit('nav');
  },

  async start() {
    const { destination } = nav;
    if (!destination) return;
    if (!gps.position) {
      Object.assign(nav, { state: 'error', error: 'Falta la señal GPS para calcular la ruta.' });
      bus.emit('nav');
      return;
    }
    Object.assign(nav, { state: 'loading', error: '' });
    bus.emit('nav');
    try {
      const route = await getRoute(gps.position, destination);
      if (nav.destination !== destination) return;
      setRoute(route);
    } catch (error) {
      if (nav.destination !== destination) return;
      Object.assign(nav, { state: 'error', error: error.message });
    }
    bus.emit('nav');
  },

  cancel() {
    Object.assign(nav, { destination: null, route: null, state: 'idle', error: '', progress: null });
    bus.emit('nav');
  }
};

let along = []; // metros acumulados en cada punto de la ruta
let nearest = 0;
let offCount = 0;
let reroutedAt = 0;

function setRoute(route) {
  along = [0];
  for (let i = 1; i < route.line.length; i += 1) along.push(along[i - 1] + haversine(route.line[i - 1], route.line[i]));
  /* Las distancias de los pasos se ajustan a la longitud medida de la línea. */
  const scale = route.distance > 0 ? along[along.length - 1] / route.distance : 1;
  route.steps.forEach((step) => { step.start *= scale; });
  nearest = 0;
  offCount = 0;
  Object.assign(nav, { route, state: 'active', error: '' });
  measure(gps.position);
}

/* Punto más cercano de un tramo, en metros sobre un plano local. */
function project(p, a, b) {
  const kx = 111320 * Math.cos(p.lat * Math.PI / 180);
  const ky = 110540;
  const [ax, ay] = [(a.lon - p.lon) * kx, (a.lat - p.lat) * ky];
  const [bx, by] = [(b.lon - p.lon) * kx, (b.lat - p.lat) * ky];
  const [dx, dy] = [bx - ax, by - ay];
  const t = Math.min(1, Math.max(0, -(ax * dx + ay * dy) / (dx * dx + dy * dy || 1)));
  return { t, distance: Math.hypot(ax + t * dx, ay + t * dy) };
}

function locate(position, from, to) {
  const { line } = nav.route;
  let best = { distance: Infinity, index: nearest, t: 0 };
  for (let i = Math.max(0, from); i < Math.min(line.length - 1, to); i += 1) {
    const hit = project(position, line[i], line[i + 1]);
    if (hit.distance < best.distance) best = { distance: hit.distance, index: i, t: hit.t };
  }
  return best;
}

function measure(position) {
  const { route } = nav;
  /* Primero se busca cerca del último punto, para no saltar a otro tramo donde la ruta se cruza. */
  let hit = locate(position, nearest - 5, nearest + 250);
  if (hit.distance > OFF_ROUTE_M) hit = locate(position, 0, route.line.length);
  nearest = hit.index;
  const total = along[along.length - 1];
  const done = route.line.length > 1 ? along[hit.index] + hit.t * (along[hit.index + 1] - along[hit.index]) : 0;
  const remaining = Math.max(0, total - done);
  const step = route.steps.find((s) => s.type !== 'depart' && s.start > done + 8) || route.steps[route.steps.length - 1];
  const seconds = total > 0 ? route.duration * (remaining / total) : 0;
  nav.progress = {
    step,
    index: route.steps.indexOf(step),
    toManeuver: Math.max(0, step.start - done),
    remaining,
    seconds,
    arrival: new Date(Date.now() + seconds * 1000)
  };
  return hit.distance;
}

async function reroute(position) {
  const { destination } = nav;
  reroutedAt = Date.now();
  try {
    const route = await getRoute(position, destination);
    if (nav.destination === destination && nav.state === 'active') {
      setRoute(route);
      bus.emit('nav');
    }
  } catch (error) {
    console.info(`No se pudo recalcular: ${error.message}`); // sigue la ruta anterior y se reintenta
  }
}

function trackRoute(position) {
  if (nav.state !== 'active') return;
  const off = measure(position);
  if (nav.progress.remaining < ARRIVE_M && off < OFF_ROUTE_M) {
    const { name } = nav.destination;
    nav.cancel();
    bus.emit('arrived', name);
    return;
  }
  offCount = off > OFF_ROUTE_M + position.accuracy ? offCount + 1 : 0;
  if (offCount >= 3 && navigator.onLine && Date.now() - reroutedAt > 20000) reroute(position);
  bus.emit('nav-progress');
}

/* ---------- Mapa ---------- */
const TILE_URL = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
const ATTRIBUTION = '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> · OSRM · <a href="https://www.openstreetmap.org/fixthemap" target="_blank" rel="noopener">Corregir</a>';

/* Dibujo de fondo cuando no hay red: calles genéricas, sin ubicación real. */
const FALLBACK = `<svg class="map-fallback" viewBox="0 0 400 300" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
  <rect width="400" height="300" fill="#E9EEE6"/><path d="M0 0H130V80L0 120Z" fill="#CDE8C8"/><path d="M270 190L400 150V300H240Z" fill="#CDE8C8"/>
  <path d="M-10 250C80 220 120 280 210 310" stroke="#A9D4F5" stroke-width="34" fill="none"/>
  <g stroke="#fff" fill="none" stroke-width="9"><path d="M60 -10L110 310M170 -10L200 310M300 -10L260 310M-10 60L410 20M-10 150L410 120M-10 210L410 230"/></g>
  <path d="M-10 190C120 170 190 110 410 70" stroke="#FFC960" stroke-width="13" fill="none"/></svg>`;

const root = document.createElement('div');
root.className = 'map-host';
root.innerHTML = FALLBACK;
const canvas = document.createElement('div');
root.append(canvas);

let map = null;
let marker = null;
let routeLayer = null;
let placesLayer = null;
let arrow = null;
let touches = 0;
['touchstart', 'touchend', 'touchcancel'].forEach((name) => canvas.addEventListener(name, (event) => { touches = event.touches.length; }, { passive: true }));

export const mapView = {
  follow: true,
  tilesFailed: false,

  get ready() { return Boolean(map); },

  /* El mapa es uno solo: se traslada entre el Dashboard y el módulo Mapas. */
  mount(host, { offset = 0 } = {}) {
    host.prepend(root);
    if (!map && window.L) createMap();
    mapView.offset = offset;
    if (!map) return;
    requestAnimationFrame(() => {
      if (!root.isConnected) return;
      map.invalidateSize({ animate: false });
      if (mapView.follow) center(false, closeZoom());
    });
  },

  recenter() {
    mapView.follow = true;
    center(false, closeZoom());
    bus.emit('map-follow');
  },

  zoom(step) {
    if (!map) return;
    /* Con seguimiento activo el zoom mantiene al auto en el centro. */
    if (mapView.follow && gps.last) center(true, Math.min(19, Math.max(3, map.getZoom() + step)));
    else map.setZoom(map.getZoom() + step);
  },

  showPlaces(places, onPick) {
    if (!map) return;
    placesLayer.clearLayers();
    places.forEach((place) => {
      const pin = document.createElement('div');
      pin.className = 'pin-poi';
      pin.append(symbol('pin'));
      window.L.marker([place.lat, place.lon], {
        icon: window.L.divIcon({ html: pin, className: '', iconSize: [34, 34], iconAnchor: [17, 32] }),
        title: place.name,
        alt: place.name
      }).on('click', () => onPick(place)).addTo(placesLayer);
    });
    if (places.length) {
      mapView.follow = false;
      bus.emit('map-follow');
      const points = places.map((p) => [p.lat, p.lon]);
      if (places.length > 1 && gps.position) points.push([gps.position.lat, gps.position.lon]);
      fit(window.L.latLngBounds(points));
    }
  },

  fitRoute() {
    if (!map || !nav.route) return;
    mapView.follow = false;
    bus.emit('map-follow');
    fit(window.L.latLngBounds(nav.route.line.map((p) => [p.lat, p.lon])));
  }
};

function fit(bounds) {
  /* Sin animación: Leaflet ignora cualquier otro movimiento mientras anima un cambio de zoom. */
  map.fitBounds(bounds, { animate: false, paddingTopLeft: [mapView.offset + 30, 40], paddingBottomRight: [90, 40], maxZoom: 16 });
}

/* offset es el ancho que tapa el panel izquierdo; el auto se centra en lo que queda a la vista. */
const closeZoom = () => (map.getZoom() < 15 ? 16 : map.getZoom());

function center(animate, zoom) {
  const here = gps.last;
  if (!map || !here) return;
  const level = zoom || map.getZoom();
  const point = map.project([here.lat, here.lon], level).subtract([mapView.offset / 2, 0]);
  map.setView(map.unproject(point, level), level, { animate });
}

function createMap() {
  const { L } = window;
  const start = gps.last;
  map = L.map(canvas, { zoomControl: false, attributionControl: true, minZoom: 3, maxZoom: 19 })
    .setView(start ? [start.lat, start.lon] : [-15, -65], start ? 16 : 3);
  map.attributionControl.setPrefix(false);
  const tiles = L.tileLayer(TILE_URL, { maxZoom: 19, attribution: ATTRIBUTION, referrerPolicy: 'strict-origin-when-cross-origin' }).addTo(map);
  const failed = (value) => {
    if (mapView.tilesFailed === value) return;
    mapView.tilesFailed = value;
    bus.emit('map-tiles');
  };
  tiles.on('tileerror', () => failed(true));
  tiles.on('tileload', () => failed(false));

  routeLayer = L.layerGroup().addTo(map);
  placesLayer = L.layerGroup().addTo(map);

  const me = document.createElement('div');
  me.className = 'me';
  me.innerHTML = '<svg viewBox="0 0 44 44" aria-hidden="true"><path d="M22 0L28.6 8.6H15.4Z" fill="#0A84FF" stroke="#fff" stroke-width="1.6"/></svg>';
  arrow = me.firstElementChild;
  marker = L.marker([0, 0], { icon: L.divIcon({ html: me, className: '', iconSize: [44, 44], iconAnchor: [22, 22] }), interactive: false, keyboard: false, zIndexOffset: 1000 });

  map.on('dragstart', () => {
    mapView.follow = false;
    bus.emit('map-follow');
  });
  drawPosition();
  drawRoute();
}

function drawPosition() {
  const here = gps.last;
  if (!map || !here) return;
  marker.setLatLng([here.lat, here.lon]);
  if (!map.hasLayer(marker)) marker.addTo(map);
  const heading = gps.position && gps.position.heading;
  arrow.style.display = Number.isFinite(heading) ? '' : 'none';
  arrow.style.transform = `rotate(${heading || 0}deg)`;
  arrow.parentElement.classList.toggle('stale', gps.state !== 'fix');
}

function drawRoute() {
  if (!map) return;
  const { L } = window;
  routeLayer.clearLayers();
  if (nav.route) {
    const line = nav.route.line.map((p) => [p.lat, p.lon]);
    L.polyline(line, { color: '#fff', weight: 11, opacity: 0.9, interactive: false }).addTo(routeLayer);
    L.polyline(line, { color: '#0A6CFF', weight: 7, interactive: false }).addTo(routeLayer);
  }
  if (nav.destination) {
    const pin = document.createElement('div');
    pin.className = 'pin-poi';
    pin.append(symbol('pin'));
    L.marker([nav.destination.lat, nav.destination.lon], {
      icon: L.divIcon({ html: pin, className: '', iconSize: [34, 34], iconAnchor: [17, 32] }), interactive: false, keyboard: false
    }).addTo(routeLayer);
  }
}

let located = false;
bus.on('gps', () => {
  drawPosition();
  if (!map || touches > 0 || !mapView.follow || !root.isConnected || !root.offsetParent) return;
  center(located, located ? undefined : closeZoom()); // la primera lectura acerca el mapa
  located = true;
});
bus.on('gps-state', drawPosition);

let drawnRoute = null;
let drawnDestination = null;
bus.on('nav', () => {
  if (nav.destination !== drawnDestination || nav.route !== drawnRoute) {
    drawnDestination = nav.destination;
    drawnRoute = nav.route;
    if (nav.destination && placesLayer) placesLayer.clearLayers();
    drawRoute();
  }
});
