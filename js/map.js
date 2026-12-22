/* CarDash: GPS en vivo, viaje y ruta activa. El dibujo del mapa está en mapview.js. */

import { bus, store, settings } from './config.js';
import { getRoute, haversine, withText } from './services.js';
import { inZone, onRoad, roadAt, routeZone } from './zona.js';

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
const SLOW_KMH = 7; // por debajo, el rumbo del GPS es ruido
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
  /* Detenido no hay rumbo fiable: vale el último en marcha, también el del viaje anterior si se sigue en el mismo lugar. */
  if ((position.speed || 0) < SLOW_KMH) {
    const before = previous || store.get('lastPosition');
    position.heading = before && Number.isFinite(before.heading) && haversine(before, position) < 150 ? before.heading : null;
  }

  gps.position = position;
  setGps('fix');
  trackTrip(position);
  trackRoute(position);
  if (Date.now() - lastSaved > 30000) {
    lastSaved = Date.now();
    store.set('lastPosition', { lat: position.lat, lon: position.lon, heading: position.heading });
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

/* Dónde dibujar el auto: sobre la calle y mirando hacia donde avanza. Estacionado, el GPS suele caer dentro
   de la vereda o de una casa, así que se busca la calle más lejos que en marcha. */
const PARKED_REACH = 60;
const DRIVING_REACH = 30;
let parked = null; // {at, spot}: detenido, el auto no salta de una calle a otra por el vaivén del GPS
let turned = null; // rumbo elegido con el botón de girar, válido hasta volver a avanzar

export function carPlace(position) {
  const raw = { lat: position.lat, lon: position.lon, heading: Number.isFinite(position.heading) ? position.heading : null };
  if ((position.speed || 0) >= SLOW_KMH && raw.heading !== null) {
    parked = null;
    turned = null;
    const spot = onRoad(position, raw.heading, DRIVING_REACH);
    return spot && spot.aligned ? { lat: spot.lat, lon: spot.lon, heading: spot.bearing } : raw;
  }
  if (!parked || (position.speed || 0) > 2 || haversine(parked.at, position) > 25) {
    const spot = onRoad(position, raw.heading, PARKED_REACH);
    parked = spot && { at: position, spot };
  }
  const place = parked ? { lat: parked.spot.lat, lon: parked.spot.lon, heading: parked.spot.bearing } : raw;
  return turned === null ? place : { ...place, heading: turned };
}

/* Da media vuelta al mapa cuando el auto detenido mira al otro lado. */
export function turnAround() {
  if (!gps.position) return;
  turned = ((carPlace(gps.position).heading || 0) + 180) % 360;
  gps.position.heading = turned;
  store.set('lastPosition', { lat: gps.position.lat, lon: gps.position.lon, heading: turned });
  bus.emit('gps', gps.position);
}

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

/* Dentro de la zona descargada la ruta se calcula en el iPhone; fuera, la entrega OSRM. */
async function planRoute(from, to) {
  if (inZone(from) && inZone(to)) {
    try {
      return withText(await routeZone(from, to));
    } catch (error) {
      if (!navigator.onLine) throw error;
    }
  }
  if (!navigator.onLine) throw new Error('Sin conexión solo hay rutas en Talca, Linares y alrededores.');
  return getRoute(from, to);
}

export const nav = {
  destination: null,
  route: null,
  state: 'idle', // idle · preview · loading · active · error
  error: '',
  progress: null, // {step, index, toManeuver, remaining, seconds, arrival, done, off, limit}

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
      const route = await planRoute(gps.position, destination);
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
  const step = route.steps.find((s) => !['depart', 'new name'].includes(s.type) && s.start > done + 8) || route.steps[route.steps.length - 1];
  const seconds = total > 0 ? route.duration * (remaining / total) : 0;
  nav.progress = {
    step,
    index: route.steps.indexOf(step),
    toManeuver: Math.max(0, step.start - done),
    remaining,
    seconds,
    arrival: new Date(Date.now() + seconds * 1000),
    done,
    off: hit.distance,
    limit: (route.limits && route.limits[hit.index + 1]) || 0
  };
  return hit.distance;
}

async function reroute(position) {
  const { destination } = nav;
  reroutedAt = Date.now();
  try {
    const route = await planRoute(position, destination);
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
  if (offCount >= 3 && Date.now() - reroutedAt > (inZone(position) ? 5000 : 20000)) reroute(position);
  bus.emit('nav-progress');
}

/* Punto y rumbo de la ruta a cierta distancia de su inicio. */
export function alongRoute(meters) {
  const { line } = nav.route;
  const target = Math.min(Math.max(0, meters), along[along.length - 1]);
  let [low, high] = [0, along.length - 1];
  while (high - low > 1) {
    const middle = (low + high) >> 1;
    if (along[middle] <= target) low = middle;
    else high = middle;
  }
  const t = (target - along[low]) / (along[high] - along[low] || 1);
  return { lat: line[low].lat + (line[high].lat - line[low].lat) * t, lon: line[low].lon + (line[high].lon - line[low].lon) * t, index: low };
}

/* ---------- Calle actual ---------- */
export const road = { name: '', limit: 0 };
let roadAsked = 0;

bus.on('gps', async (position) => {
  if (Date.now() - roadAsked < 1500) return;
  roadAsked = Date.now();
  const found = await roadAt(position).catch(() => null);
  const next = found || { name: '', limit: 0 };
  if (next.name === road.name && next.limit === road.limit) return;
  Object.assign(road, next);
  bus.emit('road');
});

/* ---------- Avisos de voz ---------- */
const spoken = { step: null, far: false, near: false };

/* Dos avisos por maniobra: uno con anticipación y otro justo antes. */
bus.on('nav-progress', () => {
  if (nav.state !== 'active' || !nav.progress) return;
  const { step, toManeuver } = nav.progress;
  if (step !== spoken.step) Object.assign(spoken, { step, far: false, near: false });
  if (step.type === 'arrive') return;
  const speed = gps.speed || 0;
  const nearAt = Math.max(45, speed * 1.6);
  const farAt = speed > 75 ? 1000 : 300;
  const text = step.text.charAt(0).toLowerCase() + step.text.slice(1);
  if (!spoken.near && toManeuver <= nearAt) {
    Object.assign(spoken, { far: true, near: true });
    bus.emit('say', step.text);
  } else if (!spoken.far && toManeuver <= farAt && toManeuver > nearAt * 1.5) {
    spoken.far = true;
    bus.emit('say', `En ${spokenDistance(toManeuver)}, ${text}`);
  }
});

function spokenDistance(meters) {
  if (settings().unit === 'mph') return formatDistance(meters).replace('mi', 'millas');
  if (meters > 950) return meters < 1500 ? 'un kilómetro' : `${Math.round(meters / 1000)} kilómetros`;
  return `${Math.round(meters / 50) * 50} metros`;
}
