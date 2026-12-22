/* CarDash: servicios. Clima, búsqueda, rutas, enlaces a otras apps, radio, archivos .vcf/.ics, voz y pantalla activa. */

import { inZone, poiZone, searchZone } from './zona.js';
import { bus, store, uid } from './config.js';

/* ---------- Red ---------- */
export async function fetchJson(url, { timeout = 12000 } = {}) {
  if (!navigator.onLine) throw new Error('Sin conexión a internet.');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  try {
    const response = await fetch(url, { signal: controller.signal, headers: { Accept: 'application/json' } });
    if (response.status === 429) throw new Error('El servicio alcanzó su límite de consultas. Prueba más tarde.');
    if (!response.ok) throw new Error(`El servicio respondió con un error (${response.status}).`);
    return await response.json();
  } catch (error) {
    if (error.name === 'AbortError') throw new Error('El servicio tardó demasiado en responder.');
    if (error instanceof TypeError) throw new Error('No se pudo conectar con el servicio.');
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

/* Nominatim y OSRM aceptan como máximo una consulta por segundo. */
function rateLimited(minGap) {
  let last = 0;
  let queue = Promise.resolve();
  return (task) => {
    const run = queue.then(async () => {
      const wait = last + minGap - Date.now();
      if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
      last = Date.now();
      return task();
    });
    queue = run.catch(() => undefined);
    return run;
  };
}
const nominatimQueue = rateLimited(1100);
const osrmQueue = rateLimited(1100);

/* ---------- Geometría ---------- */
export function haversine(a, b) {
  const rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad;
  const dLon = (b.lon - a.lon) * rad;
  const s = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLon / 2) ** 2;
  return 12742000 * Math.asin(Math.min(1, Math.sqrt(s)));
}

/* ---------- Clima (Open-Meteo) ---------- */
const WMO = {
  0: ['Despejado', 'sun'], 1: ['Mayormente despejado', 'partly'], 2: ['Parcialmente nublado', 'partly'], 3: ['Nublado', 'cloud'],
  45: ['Niebla', 'fog'], 48: ['Niebla con escarcha', 'fog'],
  51: ['Llovizna débil', 'drizzle'], 53: ['Llovizna', 'drizzle'], 55: ['Llovizna intensa', 'drizzle'],
  56: ['Llovizna helada débil', 'drizzle'], 57: ['Llovizna helada', 'drizzle'],
  61: ['Lluvia débil', 'rain'], 63: ['Lluvia', 'rain'], 65: ['Lluvia intensa', 'rain'],
  66: ['Lluvia helada débil', 'rain'], 67: ['Lluvia helada', 'rain'],
  71: ['Nieve débil', 'snow'], 73: ['Nieve', 'snow'], 75: ['Nieve intensa', 'snow'], 77: ['Granos de nieve', 'snow'],
  80: ['Chubascos débiles', 'rain'], 81: ['Chubascos', 'rain'], 82: ['Chubascos fuertes', 'rain'],
  85: ['Chubascos de nieve', 'snow'], 86: ['Chubascos de nieve fuertes', 'snow'],
  95: ['Tormenta', 'storm'], 96: ['Tormenta con granizo', 'storm'], 99: ['Tormenta con granizo fuerte', 'storm']
};

export function weatherInfo(code, isDay = true) {
  const [label, kind] = WMO[code] || ['Sin descripción', 'cloud'];
  const night = { sun: 'moon', partly: 'partly-night' };
  return { label, icon: `w-${(!isDay && night[kind]) || kind}` };
}

const WEATHER_TTL = 15 * 60 * 1000;
let weatherRequest = null;

export function cachedWeather() {
  const cache = store.get('weatherCache');
  return cache && cache.data && cache.data.current && cache.data.daily ? cache : null;
}

export async function getWeather(position, { force = false } = {}) {
  const lat = Number(position.lat.toFixed(2));
  const lon = Number(position.lon.toFixed(2));
  const cache = cachedWeather();
  const near = cache && haversine(cache, { lat, lon }) < 15000;
  if (!force && near && Date.now() - cache.at < WEATHER_TTL) return cache;
  if (weatherRequest) return weatherRequest;

  const params = new URLSearchParams({
    latitude: lat,
    longitude: lon,
    current: 'temperature_2m,apparent_temperature,relative_humidity_2m,is_day,precipitation,weather_code,wind_speed_10m',
    daily: 'weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max',
    timezone: 'auto',
    forecast_days: 5
  });
  weatherRequest = fetchJson(`https://api.open-meteo.com/v1/forecast?${params}`)
    .then((data) => {
      if (!data.current || !data.daily) throw new Error('El pronóstico llegó incompleto.');
      const fresh = { at: Date.now(), lat, lon, data: { current: data.current, daily: data.daily } };
      store.set('weatherCache', fresh);
      return fresh;
    })
    .finally(() => { weatherRequest = null; });
  return weatherRequest;
}

/* ---------- Búsqueda (Nominatim) ---------- */
export const POIS = [
  { id: 'fuel', label: 'Bencineras', icon: 'fuel', query: '[fuel]' },
  { id: 'parking', label: 'Estacionar', icon: 'parking', query: '[parking]' },
  { id: 'pharmacy', label: 'Farmacias', icon: 'pharmacy', query: '[pharmacy]' },
  { id: 'supermarket', label: 'Supermercados', icon: 'cart', query: '[supermarket]' },
  { id: 'restaurant', label: 'Comida', icon: 'food', query: '[restaurant]' }
];

function toPlace(row) {
  const address = row.display_name || '';
  const name = row.name || address.split(',')[0] || 'Lugar';
  return { id: uid(), name, address: address.startsWith(`${name}, `) ? address.slice(name.length + 2) : address, lat: Number(row.lat), lon: Number(row.lon) };
}

const searchCache = new Map();

function box(center, km) {
  const dLat = km / 111;
  const dLon = km / (111 * Math.max(0.2, Math.cos(center.lat * Math.PI / 180)));
  return [center.lon - dLon, center.lat + dLat, center.lon + dLon, center.lat - dLat].map((n) => n.toFixed(4)).join(',');
}

async function nominatim(params, timeout) {
  const query = new URLSearchParams({ format: 'jsonv2', 'accept-language': 'es', ...params }).toString();
  if (searchCache.has(query)) return searchCache.get(query);
  const rows = await nominatimQueue(() => fetchJson(`https://nominatim.openstreetmap.org/search?${query}`, { timeout }));
  const places = (Array.isArray(rows) ? rows : []).map(toPlace).filter((p) => Number.isFinite(p.lat) && Number.isFinite(p.lon));
  searchCache.set(query, places);
  return places;
}

/* Primero se busca en la zona guardada. Si hay pocos resultados, se agregan los del resto del país.
   near favorece los resultados cercanos, sin excluir los lejanos. */
export async function searchPlaces(text, near) {
  const local = !near || inZone(near) ? await searchZone(text, near).catch(() => []) : [];
  if (local.length >= 3 || (local.length && !navigator.onLine)) return local;
  const params = { q: text.trim().slice(0, 200), limit: 8 };
  if (near) params.viewbox = box(near, 40);
  try {
    const wide = await nominatim(params, local.length ? 4000 : 12000); // con mala señal no se demora lo ya encontrado
    return [...local, ...wide.filter((p) => !local.some((q) => haversine(p, q) < 60))];
  } catch (error) {
    if (local.length) return local;
    throw error;
  }
}

export async function searchPoi(poi, near) {
  let places = inZone(near) ? await poiZone(poi.id, near).catch(() => []) : [];
  if (places.length >= 3 || (places.length && !navigator.onLine)) return places;
  const local = places;
  places = [];
  for (const km of [4, 15]) {
    try {
      places = await nominatim({ q: poi.query, limit: 15, bounded: 1, viewbox: box(near, km) }, local.length ? 4000 : 12000);
    } catch (error) {
      if (local.length) break;
      throw error;
    }
    if (places.length) break;
  }
  return [...local, ...places.filter((p) => !local.some((q) => haversine(p, q) < 60))].sort((a, b) => haversine(near, a) - haversine(near, b));
}

/* ---------- Rutas (OSRM) ---------- */
const TURN = {
  left: 'a la izquierda', right: 'a la derecha', 'slight left': 'levemente a la izquierda', 'slight right': 'levemente a la derecha',
  'sharp left': 'cerrado a la izquierda', 'sharp right': 'cerrado a la derecha', straight: 'recto', uturn: 'en U'
};

function instruction(step) {
  const { type, modifier = 'straight', exit } = step.maneuver;
  const road = step.name || step.ref || '';
  const onto = road ? ` por ${road}` : '';
  const side = modifier.includes('left') ? 'izquierda' : modifier.includes('right') ? 'derecha' : '';
  switch (type) {
    case 'depart': return `Sal${onto}`;
    case 'arrive': return side ? `Llegas: tu destino está a la ${side}` : 'Llegas a tu destino';
    case 'roundabout':
    case 'rotary':
    case 'exit roundabout':
    case 'exit rotary':
      return exit ? `En la rotonda, toma la salida ${exit}${onto}` : `Entra en la rotonda y sigue${onto}`;
    case 'merge': return `Incorpórate${side ? ` por la ${side}` : ''}${road ? ` a ${road}` : ''}`;
    case 'on ramp': return `Toma la entrada${side ? ` de la ${side}` : ''}${road ? ` hacia ${road}` : ''}`;
    case 'off ramp': return `Toma la salida${side ? ` de la ${side}` : ''}${road ? ` hacia ${road}` : ''}`;
    case 'fork': return side ? `En la bifurcación, mantente a la ${side}${onto}` : `En la bifurcación, sigue recto${onto}`;
    case 'new name': return road ? `Continúa por ${road}` : 'Continúa recto';
    default:
      if (modifier === 'uturn') return `Haz un giro en U${onto}`;
      if (modifier === 'straight') return `Sigue recto${onto}`;
      return `Gira ${TURN[modifier] || 'donde se indica'}${onto}`;
  }
}

/* Dibujo de cada maniobra: nombre del símbolo y cómo orientarlo. */
export function maneuverIcon({ type, modifier = 'straight' }) {
  if (type === 'arrive') return ['m-arrive', {}];
  if (/roundabout|rotary/.test(type)) return ['m-roundabout', {}];
  if (modifier === 'uturn') return ['m-uturn', { mirror: true }];
  if (modifier === 'slight left') return ['m-straight', { rotate: -40 }];
  if (modifier === 'slight right') return ['m-straight', { rotate: 40 }];
  if (modifier.includes('left')) return ['m-right', { mirror: true }];
  if (modifier.includes('right')) return ['m-right', {}];
  return ['m-straight', {}];
}

/* Añade el texto en español a los pasos calculados en el iPhone. */
export function withText(route) {
  route.steps.forEach((step) => { step.text = instruction({ name: step.name, maneuver: step }); });
  return route;
}

export async function getRoute(from, to) {
  const point = (p) => `${p.lon.toFixed(6)},${p.lat.toFixed(6)}`;
  const url = `https://router.project-osrm.org/route/v1/driving/${point(from)};${point(to)}?overview=full&geometries=geojson&steps=true`;
  const data = await osrmQueue(() => fetchJson(url, { timeout: 20000 }));
  if (data.code !== 'Ok' || !data.routes || !data.routes.length) throw new Error('No hay una ruta en auto hasta ese lugar.');
  const [route] = data.routes;
  let before = 0;
  const steps = route.legs.flatMap((leg) => leg.steps).map((step) => {
    const item = {
      start: before,
      distance: step.distance,
      text: instruction(step),
      type: step.maneuver.type,
      modifier: step.maneuver.modifier
    };
    before += step.distance;
    return item;
  });
  return {
    distance: route.distance,
    duration: route.duration,
    line: route.geometry.coordinates.map(([lon, lat]) => ({ lat, lon })),
    steps
  };
}

/* ---------- Enlaces a otras apps ---------- */
const SCHEMES = ['tel:', 'sms:', 'whatsapp:', 'waze:', 'comgooglemaps:', 'spotify:', 'podcasts:', 'shortcuts:', 'music:', 'youtubemusic:', 'https:'];

export const cleanPhone = (phone) => {
  const value = String(phone || '').trim();
  return (value.startsWith('+') ? '+' : '') + value.replace(/[^\d*#]/g, '');
};

const coords = (p) => `${Number(p.lat).toFixed(6)},${Number(p.lon).toFixed(6)}`;

export const links = {
  call: (phone) => `tel://${encodeURIComponent(cleanPhone(phone)).replace('%2B', '+')}`,
  sms: (phone, body) => `sms:${encodeURIComponent(cleanPhone(phone)).replace('%2B', '+')}&body=${encodeURIComponent(body)}`,
  whatsapp: (phone, body) => (phone
    ? `whatsapp://send?phone=${cleanPhone(phone).replace(/\D/g, '')}&text=${encodeURIComponent(body || '')}`
    : 'whatsapp://'),
  waze: (place) => (place ? `waze://?ll=${coords(place)}&navigate=yes` : 'waze://'),
  googlemaps: (place) => (place ? `comgooglemaps://?daddr=${coords(place)}&directionsmode=driving` : 'comgooglemaps://'),
  applemaps: (place) => (place ? `https://maps.apple.com/?daddr=${coords(place)}&dirflg=d` : 'https://maps.apple.com/'),
  spotify: () => 'spotify://',
  applemusic: () => 'music://',
  youtubemusic: () => 'youtubemusic://',
  podcasts: () => 'podcasts://',
  shortcut: (name) => `shortcuts://run-shortcut?name=${encodeURIComponent(name)}`
};

export function openLink(url) {
  let parsed;
  try {
    parsed = new URL(url);
  } catch (error) {
    return false;
  }
  if (!SCHEMES.includes(parsed.protocol)) return false;
  bus.emit('leaving');
  window.location.href = url;
  return true;
}

/* ---------- Radio online ---------- */
const audio = new Audio();
audio.preload = 'none';

export const radio = {
  station: null,
  state: 'stop', // stop · loading · playing · error
  error: '',

  play(station = radio.station || store.get('stations')[0]) {
    if (!station) return;
    if (!/^https:\/\//i.test(station.url)) {
      radio.station = station;
      setRadio('error', 'La dirección de la radio debe empezar por https://');
      return;
    }
    radio.station = station;
    setRadio('loading');
    audio.src = station.url;
    audio.play().catch((error) => {
      if (error.name === 'AbortError' || radio.station !== station) return;
      setRadio('error', error.name === 'NotAllowedError' ? 'Toca Reproducir para iniciar la radio.' : 'Esta radio no responde o usa un formato que el iPhone no admite.');
    });
  },

  /* Una radio en vivo no se pausa: se corta y luego se retoma en directo. */
  stop() {
    audio.pause();
    audio.removeAttribute('src');
    audio.load();
    setRadio('stop');
  },

  toggle() {
    if (radio.active) radio.stop();
    else radio.play();
  },

  skip(step) {
    const stations = store.get('stations');
    if (!stations.length) return;
    const index = stations.findIndex((s) => radio.station && s.id === radio.station.id);
    radio.play(stations[(Math.max(index, step > 0 ? -1 : 0) + step + stations.length) % stations.length]);
  },

  get active() { return radio.state === 'playing' || radio.state === 'loading'; },
  get volume() { return audio.volume; },
  set volume(value) { audio.volume = Math.min(1, Math.max(0, value)); },

  /* En iPhone, Safari no deja cambiar el volumen desde una web. */
  get canSetVolume() {
    const before = audio.volume;
    const test = before > 0.5 ? before - 0.1 : before + 0.1;
    audio.volume = test;
    const works = Math.abs(audio.volume - test) < 0.01;
    audio.volume = before;
    return works;
  }
};

function setRadio(state, error = '') {
  radio.state = state;
  radio.error = error;
  if ('mediaSession' in navigator) {
    navigator.mediaSession.playbackState = radio.active ? 'playing' : 'paused';
    if (radio.station && 'MediaMetadata' in window) {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: radio.station.name,
        artist: 'CarDash',
        artwork: [{ src: new URL('./assets/icon-512.png', document.baseURI).href, sizes: '512x512', type: 'image/png' }]
      });
    }
  }
  bus.emit('radio');
}

audio.addEventListener('playing', () => setRadio('playing'));
audio.addEventListener('waiting', () => { if (radio.active) setRadio('loading'); });
audio.addEventListener('pause', () => { if (radio.active && audio.src) setRadio('stop'); });
audio.addEventListener('ended', () => setRadio('stop'));
audio.addEventListener('error', () => {
  if (audio.getAttribute('src')) setRadio('error', 'Esta radio no responde o usa un formato que el iPhone no admite.');
});

if ('mediaSession' in navigator) {
  const actions = { play: () => radio.play(), pause: () => radio.stop(), stop: () => radio.stop(), nexttrack: () => radio.skip(1), previoustrack: () => radio.skip(-1) };
  Object.entries(actions).forEach(([name, handler]) => {
    try {
      navigator.mediaSession.setActionHandler(name, handler);
    } catch (error) {
      console.info(`Acción multimedia no disponible: ${name}`);
    }
  });
}

/* ---------- Pantalla siempre activa ---------- */
let wakeSentinel = null;
let wakeWanted = false;

async function requestWake() {
  if (!wakeWanted || wakeSentinel || document.visibilityState !== 'visible') return;
  try {
    const sentinel = await navigator.wakeLock.request('screen');
    if (!wakeWanted) {
      await sentinel.release();
      return;
    }
    wakeSentinel = sentinel;
    wakeSentinel.addEventListener('release', () => { wakeSentinel = null; });
  } catch (error) {
    wakeSentinel = null; // iOS lo niega en modo de bajo consumo; se reintenta al volver a la app.
  }
}

export const wakeLock = {
  supported: window.isSecureContext && 'wakeLock' in navigator,
  set(enabled) {
    if (!wakeLock.supported) return;
    wakeWanted = enabled;
    if (enabled) requestWake();
    else if (wakeSentinel) wakeSentinel.release();
  }
};
document.addEventListener('visibilitychange', requestWake);
document.addEventListener('pointerup', requestWake);

/* ---------- Archivos .vcf ---------- */
const unfold = (text) => text.replace(/\r\n?/g, '\n').replace(/\n[ \t]/g, '');
const unescapeText = (value) => value.replace(/\\([nN,;\\])/g, (_, c) => (/n/i.test(c) ? ' ' : c)).trim();

function decodeQuotedPrintable(value) {
  const bytes = [];
  for (let i = 0; i < value.length; i += 1) {
    const hex = value[i] === '=' ? value.slice(i + 1, i + 3) : '';
    if (/^[\dA-F]{2}$/i.test(hex)) {
      bytes.push(parseInt(hex, 16));
      i += 2;
    } else {
      bytes.push(...new TextEncoder().encode(value[i]));
    }
  }
  return new TextDecoder().decode(new Uint8Array(bytes));
}

export function parseVcf(source) {
  const text = unfold(source.replace(/=\r?\n/g, ''));
  return (text.match(/BEGIN:VCARD[\s\S]*?END:VCARD/gi) || []).map((card) => {
    const fields = card.split('\n').map((row) => {
      const cut = row.indexOf(':');
      const head = row.slice(0, cut).toUpperCase().split(';');
      let value = row.slice(cut + 1);
      if (head.some((p) => p.includes('QUOTED-PRINTABLE'))) value = decodeQuotedPrintable(value);
      return { name: head[0].replace(/^.*\./, ''), params: head.slice(1).join(';'), value };
    });
    const find = (name) => fields.find((f) => f.name === name && f.value.trim());
    const phones = fields.filter((f) => f.name === 'TEL' && f.value.trim());
    const phone = phones.find((f) => /CELL|IPHONE|PREF/.test(f.params)) || phones[0];
    const parts = find('N') ? find('N').value.split(/(?<!\\);/) : [];
    const name = find('FN') ? unescapeText(find('FN').value) : unescapeText([parts[1], parts[0]].filter(Boolean).join(' '));
    const number = phone ? phone.value.replace(/^tel:/i, '').trim() : '';
    return cleanPhone(number) ? { id: uid(), name: (name || number).slice(0, 80), phone: number.slice(0, 40), favorite: false } : null;
  }).filter(Boolean);
}

/* ---------- Archivos .ics ---------- */
const DAY = 86400000;
const WEEKDAYS = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];

/* Convierte una hora de otra zona horaria a la hora real, usando la base de zonas del iPhone. */
function zonedDate(parts, zone) {
  const [y, mo, d, h, mi, s] = parts;
  if (!zone) return new Date(y, mo - 1, d, h, mi, s);
  try {
    const format = new Intl.DateTimeFormat('en-US', {
      timeZone: zone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric'
    });
    const wanted = Date.UTC(y, mo - 1, d, h, mi, s);
    let guess = wanted;
    for (let i = 0; i < 2; i += 1) {
      const seen = Object.fromEntries(format.formatToParts(new Date(guess)).map((p) => [p.type, Number(p.value)]));
      guess += wanted - Date.UTC(seen.year, seen.month - 1, seen.day, seen.hour, seen.minute, seen.second);
    }
    return new Date(guess);
  } catch (error) {
    return new Date(y, mo - 1, d, h, mi, s);
  }
}

function icsDate(field) {
  const match = field && field.value.trim().match(/^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})?(Z)?)?$/);
  if (!match) return null;
  const parts = match.slice(1, 7).map((n) => Number(n || 0));
  const zone = (field.params.match(/TZID="?([^";]+)"?/i) || [])[1];
  const make = (p) => (match[7] ? new Date(Date.UTC(p[0], p[1] - 1, ...p.slice(2))) : zonedDate(p, zone));
  return { date: make(parts), allDay: !match[4], parts, make };
}

const icsDuration = (value) => {
  const m = value.match(/^P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/);
  return m ? ((Number(m[1] || 0) * 7 + Number(m[2] || 0)) * 86400 + Number(m[3] || 0) * 3600 + Number(m[4] || 0) * 60 + Number(m[5] || 0)) * 1000 : 0;
};

/* Repeticiones diarias, semanales, mensuales y anuales entre dos fechas. */
function occurrences(start, rule, from, until) {
  const rules = Object.fromEntries(rule.split(';').map((p) => p.split('=')));
  const step = Math.max(1, Number(rules.INTERVAL) || 1);
  const limit = Number(rules.COUNT) || Infinity;
  const untilRule = rules.UNTIL ? icsDate({ value: rules.UNTIL, params: '' }) : null;
  const end = Math.min(until, untilRule ? untilRule.date.getTime() + (untilRule.allDay ? DAY - 1 : 0) : Infinity);
  const [y, mo, d, h, mi, s] = start.parts;
  const at = (year, month, day) => {
    const local = new Date(Date.UTC(year, month - 1, day));
    return { local, date: start.make([local.getUTCFullYear(), local.getUTCMonth() + 1, local.getUTCDate(), h, mi, s]) };
  };
  const days = (rules.BYDAY || '').split(',').filter(Boolean).map((v) => ({ n: parseInt(v, 10) || 0, day: WEEKDAYS.indexOf(v.slice(-2)) })).filter((v) => v.day >= 0);
  const weekday = new Date(Date.UTC(y, mo - 1, d)).getUTCDay();
  const result = [];
  let count = 0;

  for (let i = 0; i < 20000; i += 1) {
    let batch = [];
    if (rules.FREQ === 'DAILY') {
      batch = [at(y, mo, d + i * step)].filter((o) => !days.length || days.some((v) => v.day === o.local.getUTCDay()));
    } else if (rules.FREQ === 'WEEKLY') {
      const monday = d - ((weekday + 6) % 7) + i * step * 7;
      batch = (days.length ? days.map((v) => (v.day + 6) % 7) : [(weekday + 6) % 7]).sort((a, b) => a - b).map((offset) => at(y, mo, monday + offset));
    } else if (rules.FREQ === 'MONTHLY') {
      const first = new Date(Date.UTC(y, mo - 1 + i * step, 1));
      const [yy, mm] = [first.getUTCFullYear(), first.getUTCMonth() + 1];
      const length = new Date(Date.UTC(yy, mm, 0)).getUTCDate();
      if (days.length) {
        batch = days.flatMap(({ n, day }) => {
          const all = Array.from({ length }, (_, k) => k + 1).filter((k) => new Date(Date.UTC(yy, mm - 1, k)).getUTCDay() === day);
          const chosen = n > 0 ? [all[n - 1]] : n < 0 ? [all[all.length + n]] : all;
          return chosen.filter(Boolean).map((k) => at(yy, mm, k));
        }).sort((a, b) => a.date - b.date);
      } else {
        const list = rules.BYMONTHDAY ? rules.BYMONTHDAY.split(',').map(Number) : [d];
        batch = list.map((k) => (k < 0 ? length + 1 + k : k)).filter((k) => k >= 1 && k <= length).map((k) => at(yy, mm, k));
      }
    } else if (rules.FREQ === 'YEARLY') {
      batch = [at(y + i * step, mo, d)].filter((o) => o.local.getUTCDate() === d);
    } else {
      return [start.date];
    }
    for (const { date } of batch) {
      if (date < start.date) continue;
      count += 1;
      if (count > limit || date.getTime() > end) return result;
      if (date.getTime() >= from) result.push(date);
    }
    if (rules.FREQ !== 'DAILY' && at(y, mo, d).date.getTime() + i * step * (rules.FREQ === 'WEEKLY' ? 7 : 28) * DAY > end + 366 * DAY) return result;
  }
  return result;
}

export function parseIcs(source, now = Date.now()) {
  const from = now - DAY;
  const until = now + 120 * DAY;
  const overrides = new Set();
  const events = (unfold(source).match(/BEGIN:VEVENT[\s\S]*?END:VEVENT/gi) || []).map((block) => {
    const fields = block.replace(/BEGIN:VALARM[\s\S]*?END:VALARM\n?/gi, '').split('\n').map((row) => {
      const match = row.match(/^([A-Za-z-]+)((?:;(?:[^":;]|"[^"]*")*)*):([\s\S]*)$/);
      return match ? { name: match[1].toUpperCase(), params: match[2], value: match[3] } : null;
    }).filter(Boolean);
    const get = (name) => fields.find((f) => f.name === name);
    const uidValue = get('UID') ? get('UID').value.trim() : uid();
    const recurrence = icsDate(get('RECURRENCE-ID'));
    if (recurrence) overrides.add(`${uidValue}|${recurrence.date.getTime()}`);
    return { fields, get, uidValue, isOverride: Boolean(recurrence) };
  });

  return events.flatMap(({ fields, get, uidValue, isOverride }) => {
    const start = icsDate(get('DTSTART'));
    if (!start || (get('STATUS') && /CANCELLED/i.test(get('STATUS').value))) return [];
    const endField = icsDate(get('DTEND'));
    const length = endField ? endField.date - start.date : get('DURATION') ? icsDuration(get('DURATION').value.trim()) : start.allDay ? DAY : 0;
    const skipped = new Set(fields.filter((f) => f.name === 'EXDATE')
      .flatMap((f) => f.value.split(',').map((value) => icsDate({ value, params: f.params })))
      .filter(Boolean).map((e) => e.date.getTime()));
    const rule = !isOverride && get('RRULE');
    const dates = rule ? occurrences(start, rule.value.trim(), from - length, until) : [start.date];
    return dates
      .filter((date) => date.getTime() + length >= from)
      .filter((date) => !skipped.has(date.getTime()) && (isOverride || !overrides.has(`${uidValue}|${date.getTime()}`)))
      .map((date) => ({
        id: uid(),
        title: (get('SUMMARY') ? unescapeText(get('SUMMARY').value) : 'Evento').slice(0, 160) || 'Evento',
        start: date.toISOString(),
        end: length ? new Date(date.getTime() + length).toISOString() : null,
        allDay: start.allDay,
        location: get('LOCATION') ? unescapeText(get('LOCATION').value).slice(0, 300) : '',
        source: `${uidValue}|${date.toISOString()}`.slice(0, 200)
      }));
  }).sort((a, b) => a.start.localeCompare(b.start)).slice(0, 600);
}

/* ---------- Voz ---------- */
const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;

export const voice = {
  canListen: Boolean(Recognition),

  /* Escucha una frase. onText recibe el texto; onEnd, un mensaje de error o una cadena vacía. */
  listen({ onText, onEnd }) {
    const recognition = new Recognition();
    let problem = '';
    let heard = false;
    recognition.lang = 'es-ES';
    recognition.interimResults = false;
    recognition.maxAlternatives = 1;
    recognition.onresult = (event) => {
      heard = true;
      onText(event.results[0][0].transcript);
      recognition.stop();
    };
    recognition.onerror = (event) => {
      if (event.error === 'aborted') return;
      problem = event.error === 'no-speech' ? 'No escuché nada. Toca el micrófono e inténtalo otra vez.'
        : 'El iPhone no permite escuchar aquí. Usa el dictado del teclado.';
    };
    recognition.onend = () => onEnd(problem || (heard ? '' : 'No escuché nada. Toca el micrófono e inténtalo otra vez.'));
    try {
      recognition.start();
    } catch (error) {
      onEnd('El iPhone no permite escuchar aquí. Usa el dictado del teclado.');
    }
    return () => recognition.abort();
  },

  speak(text) {
    if (!('speechSynthesis' in window)) return;
    window.speechSynthesis.cancel();
    const phrase = new SpeechSynthesisUtterance(text);
    const voices = window.speechSynthesis.getVoices().filter((v) => v.lang.startsWith('es'));
    const chosen = voices.find((v) => v.lang === navigator.language) || voices[0];
    if (chosen) phrase.voice = chosen;
    phrase.lang = chosen ? chosen.lang : 'es-ES';
    window.speechSynthesis.speak(phrase);
  }
};
