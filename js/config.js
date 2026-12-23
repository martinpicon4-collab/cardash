/* CarDash: catálogo de apps, valores iniciales y datos guardados en el iPhone. */

const PREFIX = 'cardash.v1.';

/* Orden exacto de la cuadrícula: 8 por página. */
export const APPS = [
  { id: 'telefono', label: 'Teléfono' },
  { id: 'musica', label: 'Música' },
  { id: 'mapas', label: 'Mapas' },
  { id: 'mensajes', label: 'Mensajes' },
  { id: 'reproduciendo', label: 'Reproduciendo' },
  { id: 'auto', label: 'Mi Auto' },
  { id: 'radios', label: 'Radios' },
  { id: 'agenda', label: 'Agenda' },
  { id: 'waze', label: 'Waze', link: 'waze' },
  { id: 'googlemaps', label: 'Google Maps', link: 'googlemaps' },
  { id: 'applemaps', label: 'Apple Maps', link: 'applemaps' },
  { id: 'spotify', label: 'Spotify', link: 'spotify' },
  { id: 'whatsapp', label: 'WhatsApp', link: 'whatsapp' },
  { id: 'clima', label: 'Clima' },
  { id: 'voz', label: 'Voz' },
  { id: 'ajustes', label: 'Ajustes' }
];

export const DEFAULTS = {
  settings: {
    carName: 'Mi Auto',
    theme: 'dia',
    dockSide: 'derecha',
    dockApps: ['waze', 'musica', 'telefono'],
    dimmer: 0,
    wakeLock: true,
    hour12: false,
    unit: 'km/h',
    guide: 'cardash',
    view3d: true,
    voiceGuide: true,
    spotifyClientId: '4db4ee896f3f441e84840b1b0292940d', // identificador público de la app de Spotify; no es una clave secreta
    statsUser: '', // usuario de stats.fm: muestra al instante la canción de un Spotify gratuito
    listenUser: '', // usuario de ListenBrainz: muestra la canción aunque Spotify sea gratuito
    shortcuts: { play: 'CarDash Play', next: 'CarDash Siguiente', prev: 'CarDash Anterior', siri: '' }
  },
  places: { home: null, work: null, favorites: [] },
  contacts: [],
  recents: [],
  templates: [
    { id: 't1', text: 'Voy en camino.' },
    { id: 't2', text: 'Llego en 10 minutos.' },
    { id: 't3', text: 'Estoy conduciendo, te llamo al llegar.' },
    { id: 't4', text: 'Ya llegué.' }
  ],
  stations: [
    { id: 's1', name: 'Radio Isla Negra', url: 'https://radioislanegra.org/radio/8000/basic.aac' },
    { id: 's2', name: 'KEXP 90.3', url: 'https://edg1-iad-kexp.streamguys1.com/kexp64.aac' },
    { id: 's3', name: 'SomaFM Secret Agent', url: 'https://ice6.somafm.com/secretagent-128-mp3' }
  ],
  events: [],
  notes: [],
  maintenance: [],
  trip: null,
  weatherCache: null,
  lastPosition: null,
  spotifySession: null,
  spotifyLogin: null,
  spotifyFree: false,
  safetyAck: false
};

/* Lo que entra en el respaldo. El viaje, la caché, la última posición y la sesión de Spotify se quedan en el teléfono. */
const BACKUP_KEYS = ['settings', 'places', 'contacts', 'recents', 'templates', 'stations', 'events', 'notes', 'maintenance'];

/* ---------- Avisos entre módulos ---------- */
const listeners = new Map();

export const bus = {
  on(name, handler) {
    if (!listeners.has(name)) listeners.set(name, new Set());
    listeners.get(name).add(handler);
    return () => listeners.get(name).delete(handler);
  },
  emit(name, detail) {
    [...(listeners.get(name) || [])].forEach((handler) => handler(detail));
  }
};

/* ---------- Lectura y escritura ---------- */
const clone = (value) => JSON.parse(JSON.stringify(value));
const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

/* Rellena lo que falte con los valores iniciales y descarta tipos que no correspondan. */
function conform(value, base) {
  if (Array.isArray(base)) return Array.isArray(value) ? value : clone(base);
  if (isObject(base)) {
    const source = isObject(value) ? value : {};
    return Object.fromEntries(Object.keys(base).map((key) => [
      key,
      base[key] === null ? (isObject(source[key]) ? source[key] : null) : conform(source[key], base[key])
    ]));
  }
  return typeof value === typeof base ? value : base;
}

/* Acepta el usuario, con o sin arroba, y el enlace del perfil. */
export const cleanStatsUser = (text) => text.trim().replace(/^.*stats\.fm\/(?:user\/)?/i, '').replace(/^@/, '').split(/[/?#]/)[0].slice(0, 64);

function cleanSettings(raw) {
  const settings = conform(raw, DEFAULTS.settings);
  const ids = APPS.map((app) => app.id);
  if (!['dia', 'noche', 'auto'].includes(settings.theme)) settings.theme = 'dia';
  if (!['derecha', 'izquierda'].includes(settings.dockSide)) settings.dockSide = 'derecha';
  if (!['km/h', 'mph'].includes(settings.unit)) settings.unit = 'km/h';
  if (!['cardash', 'waze'].includes(settings.guide)) settings.guide = 'cardash';
  settings.spotifyClientId = settings.spotifyClientId.trim() || DEFAULTS.settings.spotifyClientId;
  settings.statsUser = cleanStatsUser(settings.statsUser);
  settings.listenUser = settings.listenUser.trim().slice(0, 64);
  settings.dockApps = DEFAULTS.settings.dockApps.map((fallback, i) =>
    (ids.includes(settings.dockApps[i]) ? settings.dockApps[i] : fallback));
  settings.dimmer = Math.min(65, Math.max(0, Math.round(settings.dimmer) || 0));
  settings.carName = settings.carName.trim().slice(0, 20) || DEFAULTS.settings.carName;
  return settings;
}

function read(key) {
  try {
    const raw = localStorage.getItem(PREFIX + key);
    return raw === null ? undefined : JSON.parse(raw);
  } catch (error) {
    return undefined;
  }
}

export const store = {
  get(key) {
    const saved = read(key);
    if (saved === undefined) return clone(DEFAULTS[key]);
    if (key === 'settings') return cleanSettings(saved);
    if (DEFAULTS[key] === null) return isObject(saved) ? saved : null;
    return conform(saved, DEFAULTS[key]);
  },

  /* Devuelve false si el teléfono no dejó guardar (almacenamiento lleno o bloqueado). */
  set(key, value) {
    try {
      localStorage.setItem(PREFIX + key, JSON.stringify(value));
    } catch (error) {
      bus.emit('storage-error');
      return false;
    }
    bus.emit('data', key);
    bus.emit(`data:${key}`, value);
    return true;
  },

  update(key, change) {
    const value = store.get(key);
    const next = change(value);
    return store.set(key, next === undefined ? value : next);
  }
};

export const settings = () => store.get('settings');

export function saveSetting(key, value) {
  store.update('settings', (current) => { current[key] = value; });
}

export const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

/* ---------- Respaldo ---------- */
export function exportBackup() {
  const data = Object.fromEntries(BACKUP_KEYS.map((key) => [key, store.get(key)]));
  return JSON.stringify({ app: 'CarDash', version: 1, exportedAt: new Date().toISOString(), data }, null, 2);
}

const text = (value, max = 300) => (typeof value === 'string' || typeof value === 'number' ? String(value).slice(0, max) : '');
const isDate = (value) => typeof value === 'string' && !Number.isNaN(Date.parse(value));

export function cleanPlace(place) {
  if (!isObject(place)) return null;
  const lat = Number(place.lat);
  const lon = Number(place.lon);
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
  return { id: text(place.id, 40) || uid(), name: text(place.name, 80) || 'Lugar', address: text(place.address), lat, lon };
}

/* Cada lista importada conserva solo los campos conocidos y las filas válidas. */
const ROWS = {
  contacts: (r) => text(r.phone, 40) && { name: text(r.name, 80) || text(r.phone, 40), phone: text(r.phone, 40), favorite: r.favorite === true },
  recents: (r) => text(r.phone, 40) && isDate(r.at) && { name: text(r.name, 80), phone: text(r.phone, 40), type: text(r.type, 20), at: r.at },
  templates: (r) => text(r.text) && { text: text(r.text) },
  stations: (r) => /^https:\/\//i.test(r.url) && { name: text(r.name, 80) || 'Radio', url: text(r.url, 600) },
  events: (r) => isDate(r.start) && {
    title: text(r.title, 160) || 'Evento', start: r.start, end: isDate(r.end) ? r.end : null,
    allDay: r.allDay === true, location: text(r.location), source: text(r.source, 200)
  },
  notes: (r) => text(r.text, 4000) && { scope: r.scope === 'auto' ? 'auto' : 'agenda', text: text(r.text, 4000), at: isDate(r.at) ? r.at : new Date().toISOString() },
  maintenance: (r) => isDate(r.date) && {
    date: r.date, type: text(r.type, 40) || 'Otro', odometer: Number(r.odometer) || 0,
    liters: Number(r.liters) || 0, cost: Number(r.cost) || 0, note: text(r.note)
  }
};

export function importBackup(json) {
  let parsed;
  try {
    parsed = JSON.parse(json);
  } catch (error) {
    throw new Error('El archivo no es un JSON válido.');
  }
  if (!isObject(parsed) || parsed.app !== 'CarDash' || !isObject(parsed.data)) {
    throw new Error('Este archivo no es un respaldo de CarDash.');
  }
  const { data } = parsed;
  if (isObject(data.settings)) store.set('settings', cleanSettings(data.settings));
  if (isObject(data.places)) {
    store.set('places', {
      home: cleanPlace(data.places.home),
      work: cleanPlace(data.places.work),
      favorites: (Array.isArray(data.places.favorites) ? data.places.favorites : []).map(cleanPlace).filter(Boolean)
    });
  }
  Object.entries(ROWS).forEach(([key, clean]) => {
    if (!Array.isArray(data[key])) return;
    const rows = data[key].filter(isObject).map((row) => {
      const valid = clean(row);
      return valid ? { id: text(row.id, 40) || uid(), ...valid } : null;
    }).filter(Boolean);
    store.set(key, rows);
  });
}

export function factoryReset() {
  Object.keys(localStorage)
    .filter((key) => key.startsWith(PREFIX))
    .forEach((key) => localStorage.removeItem(key));
}
