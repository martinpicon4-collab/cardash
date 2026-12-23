/* CarDash: música. Hay tres formas de saber qué suena en Spotify:
   1. La API oficial, que también permite controlar, pero exige Spotify Premium. El acceso usa PKCE:
      no hay servidor ni clave secreta, y los permisos se guardan solo en el iPhone.
   2. stats.fm, gratuito: informa la canción en el momento, si el perfil la muestra. Solo muestra.
   3. ListenBrainz, gratuito: lee la cuenta de Spotify vinculada cada cierto tiempo. Solo muestra. */

import { bus, store, settings } from './config.js';

const AUTH_URL = 'https://accounts.spotify.com/authorize';
const TOKEN_URL = 'https://accounts.spotify.com/api/token';
const API_URL = 'https://api.spotify.com/v1/me/player';
const SCOPES = 'user-read-playback-state user-modify-playback-state';
const COVER_URL = 'https://open.spotify.com/oembed';
const STATS_URL = 'https://api.stats.fm/api/v1/users';
const LISTEN_URL = 'https://api.listenbrainz.org/1/user';
const POLL_MS = 5000;
const STATS_POLL_MS = 10000;
const LISTEN_POLL_MS = 15000;
const SILENT_POLL_MS = 60000; // Spotify no informó nada: se le vuelve a preguntar con menos frecuencia
const RECENT_MS = 10 * 60000; // una canción anterior a esto ya no se muestra como la actual

export const spotify = {
  playback: null, // {id, title, artist, image, url, duration, progress, playing, device, at}
  error: '',
  loaded: false,
  silent: false, // Spotify está conectado, pero no informa ninguna canción
  report: '', // última respuesta de Spotify, para mostrarla en Ajustes
  source: '', // servicio gratuito que informó la canción
  statsNote: '', // por qué stats.fm no entregó la canción
  before: null, // {title, minutes}: última canción informada por ListenBrainz cuando ya no es reciente

  /* Spotify rechazó la cuenta por no ser Premium: no se vuelve a consultar hasta conectar otra vez. */
  get free() { return store.get('spotifyFree'); },
  get connected() { return !spotify.free && Boolean(store.get('spotifySession')); },
  /* Los servicios gratuitos se usan siempre que Spotify no pueda decir qué suena. */
  get listening() { return Boolean(settings().statsUser || settings().listenUser) && (!spotify.connected || spotify.silent); },
  get waitingLogin() { return Boolean(store.get('spotifyLogin')); },

  /* Esta dirección debe registrarse, idéntica, en el panel de desarrolladores de Spotify. */
  get redirectUri() { return new URL('./', document.baseURI).href; },

  /* Avance estimado entre dos consultas. */
  get progress() {
    const { playback } = spotify;
    if (!playback) return 0;
    return Math.min(playback.duration, playback.progress + (playback.playing ? Date.now() - playback.at : 0));
  }
};

const changed = () => bus.emit('spotify');

/* ---------- Inicio de sesión ---------- */
const base64url = (bytes) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const random = (size) => base64url(crypto.getRandomValues(new Uint8Array(size)));

export async function connectSpotify() {
  const clientId = settings().spotifyClientId;
  const verifier = random(64);
  const state = random(16);
  const challenge = base64url(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))));
  store.set('spotifyLogin', { verifier, state, clientId, redirectUri: spotify.redirectUri });
  const params = new URLSearchParams({
    client_id: clientId, response_type: 'code', redirect_uri: spotify.redirectUri, state, scope: SCOPES, code_challenge_method: 'S256', code_challenge: challenge
  });
  window.location.assign(`${AUTH_URL}?${params}`);
}

export function disconnectSpotify() {
  store.set('spotifySession', null);
  store.set('spotifyLogin', null);
  store.set('spotifyFree', false);
  Object.assign(spotify, { playback: null, error: '', loaded: false, silent: false });
  changed();
}

function saveSession(data, clientId, previousRefresh) {
  const refreshToken = data.refresh_token || previousRefresh;
  if (typeof data.access_token !== 'string' || typeof refreshToken !== 'string') throw new Error('Spotify respondió sin permisos válidos.');
  store.set('spotifySession', { clientId, accessToken: data.access_token, refreshToken, expiresAt: Date.now() + (Number(data.expires_in) || 3600) * 1000 });
}

async function tokenRequest(body) {
  let response;
  try {
    response = await fetch(TOKEN_URL, { method: 'POST', body: new URLSearchParams(body), signal: AbortSignal.timeout(12000) });
  } catch (error) {
    throw new Error('No se pudo conectar con Spotify.');
  }
  const data = await response.json().catch(() => ({}));
  if (response.ok) return data;
  const failure = new Error(data.error === 'invalid_client' ? 'El Client ID de Spotify no es correcto. Revísalo en Ajustes.' : 'Spotify no aceptó la conexión. Inténtalo otra vez.');
  failure.code = data.error;
  throw failure;
}

/* Termina el inicio de sesión con la dirección a la que volvió Spotify. Devuelve true si quedó conectado. */
export async function finishLogin(address) {
  let params;
  try {
    params = new URL(address).searchParams;
  } catch (error) {
    throw new Error('Esa dirección no es válida.');
  }
  const login = store.get('spotifyLogin');
  if (!login || !params.get('state') || params.get('state') !== login.state) throw new Error('Esa dirección no corresponde al último intento. Pulsa Conectar otra vez.');
  store.set('spotifyLogin', null);
  if (params.get('error') || !params.get('code')) throw new Error('No se dio permiso en Spotify.');
  const data = await tokenRequest({
    grant_type: 'authorization_code', code: params.get('code'), redirect_uri: login.redirectUri, client_id: login.clientId, code_verifier: login.verifier
  });
  store.set('spotifyFree', false);
  saveSession(data, login.clientId);
  Object.assign(spotify, { error: '', loaded: false, silent: false });
  changed();
}

/* ---------- Consultas ---------- */
let refreshing = null;

function refreshSession(session) {
  if (!refreshing) {
    refreshing = tokenRequest({ grant_type: 'refresh_token', refresh_token: session.refreshToken, client_id: session.clientId })
      .then((data) => { if (spotify.connected) saveSession(data, session.clientId, session.refreshToken); })
      .catch((error) => {
        if (error.code === 'invalid_grant') {
          disconnectSpotify();
          throw new Error('La conexión con Spotify venció. Conéctala otra vez.');
        }
        throw error;
      })
      .finally(() => { refreshing = null; });
  }
  return refreshing;
}

let pausedUntil = 0;

async function request(method, path = '', retry = true) {
  if (Date.now() < pausedUntil) throw new Error('Spotify pidió esperar un momento.');
  let session = store.get('spotifySession');
  if (!session) throw new Error('Spotify no está conectado.');
  if (session.expiresAt - Date.now() < 60000) {
    await refreshSession(session);
    session = store.get('spotifySession');
    if (!session) throw new Error('Spotify no está conectado.');
  }
  let response;
  try {
    response = await fetch(API_URL + path, { method, headers: { Authorization: `Bearer ${session.accessToken}` }, signal: AbortSignal.timeout(10000) });
  } catch (error) {
    throw new Error(navigator.onLine ? 'No se pudo conectar con Spotify.' : 'Sin conexión a internet.');
  }
  if (response.status === 401 && retry) {
    await refreshSession(session);
    return request(method, path, false);
  }
  if (response.status === 429) {
    pausedUntil = Date.now() + Math.max(5, Number(response.headers.get('Retry-After')) || 30) * 1000;
    throw new Error('Spotify pidió esperar un momento.');
  }
  if (response.status === 404) throw new Error('Abre Spotify y reproduce algo para poder controlarlo.');
  if (response.status === 403) {
    const detail = await response.text();
    if (/PREMIUM/i.test(detail)) {
      store.set('spotifyFree', true);
      spotify.playback = null;
      spotify.loaded = false;
      throw new Error('Spotify pide una cuenta Premium.');
    }
    if (/registered/i.test(detail)) throw new Error('Agrega tu cuenta en «User Management» de tu app de Spotify.');
    throw new Error('Spotify no permite esa acción ahora.');
  }
  if (!response.ok) throw new Error('Spotify no está disponible. Prueba más tarde.');
  return response;
}

function readPlayback(data) {
  const { item } = data;
  if (!item) return null;
  const images = (item.album || item.show || item).images || [];
  const image = [...images].reverse().find((i) => i.width >= 240) || images[0];
  return {
    id: item.uri,
    title: item.name,
    artist: item.artists ? item.artists.map((a) => a.name).join(', ') : (item.show ? item.show.name : ''),
    image: image && /^https:/.test(image.url) ? image.url : '',
    duration: item.duration_ms || 0,
    progress: data.progress_ms || 0,
    playing: data.is_playing === true,
    device: data.device ? data.device.name : '',
    at: Date.now()
  };
}

let ticket = 0;

/* Un usuario inexistente responde 404. */
async function requestListen(user, path) {
  const response = await fetch(`${LISTEN_URL}/${encodeURIComponent(user)}/${path}`, { cache: 'no-store', signal: AbortSignal.timeout(10000) });
  if (response.status === 404) throw new Error(`ListenBrainz no conoce al usuario «${user}».`);
  if (!response.ok) throw new Error('ListenBrainz no está disponible. Prueba más tarde.');
  const { payload } = await response.json();
  return payload.listens[0] || null;
}

/* La última canción es un dato opcional: ListenBrainz puede negarlo a algunas conexiones. Si falla, se espera 10 minutos. */
let lastListenAfter = 0;

async function lastListen(user) {
  if (Date.now() < lastListenAfter) return null;
  try {
    return await requestListen(user, 'listens?count=1');
  } catch (error) {
    lastListenAfter = Date.now() + 600000;
    return null;
  }
}

/* Carátula pública de la canción. No necesita cuenta ni Premium. */
const covers = new Map();

async function coverOf(link) {
  if (!link) return '';
  if (!covers.has(link)) {
    try {
      const response = await fetch(`${COVER_URL}?url=${encodeURIComponent(link)}`, { signal: AbortSignal.timeout(8000) });
      const image = response.ok ? (await response.json()).thumbnail_url : '';
      covers.set(link, /^https:/.test(image) ? image : '');
    } catch (error) {
      return ''; // sin red: se intenta de nuevo en la próxima consulta
    }
  }
  return covers.get(link);
}

/* Canción actual según stats.fm. Devuelve null si no hay nada sonando o si el perfil no lo muestra. */
async function requestStats(user) {
  const response = await fetch(`${STATS_URL}/${encodeURIComponent(user)}/streams/current`, { cache: 'no-store', signal: AbortSignal.timeout(10000) });
  if (response.status === 404) throw new Error(`stats.fm no conoce el perfil «${user}». Copia tu «Custom url».`);
  if (response.status === 401 || response.status === 403) throw new Error('Tu perfil de stats.fm no muestra la canción actual. Actívala en su privacidad.');
  if (!response.ok) throw new Error('stats.fm no está disponible. Prueba más tarde.');
  const { item } = await response.json();
  if (!item || !item.track) return null;
  const { track } = item;
  const [id] = (track.externalIds && track.externalIds.spotify) || [];
  const link = /^[A-Za-z0-9]+$/.test(id || '') ? `https://open.spotify.com/track/${id}` : '';
  const [album] = track.albums || [];
  /* La respuesta puede venir repetida: el avance se calcula desde la hora en que empezó la canción. */
  const elapsed = Date.now() - Date.parse(item.date);
  const progress = item.isPlaying === true && elapsed > item.progressMs && elapsed < track.durationMs ? elapsed : item.progressMs || 0;
  const at = Date.now();
  const image = await coverOf(link) || (album && /^https:/.test(album.image) ? album.image : '');
  return {
    id: link, title: track.name, artist: (track.artists || []).map((a) => a.name).join(', '), image, duration: track.durationMs || 0, progress, playing: item.isPlaying === true, minutes: 0, device: '', at
  };
}

/* Describe el perfil escrito en Ajustes, para que se note si es de otra persona. */
export async function describeStats(user) {
  const read = async (path) => {
    const response = await fetch(`${STATS_URL}/${encodeURIComponent(user)}${path}`, { cache: 'no-store', signal: AbortSignal.timeout(10000) });
    if (response.status === 404) throw new Error('No existe un perfil con esa dirección. Copia completo el código de «Custom url».');
    if (!response.ok) throw new Error('stats.fm no respondió. Prueba más tarde.');
    return response.json();
  };
  try {
    const { item } = await read('');
    const intro = `Perfil encontrado: «${item.displayName}».`;
    if (item.privacySettings && item.privacySettings.currentlyPlaying === false) return `${intro} Su privacidad oculta la canción actual.`;
    if (item.spotifyAuth && item.spotifyAuth.disabled) return `${intro} Perdió la conexión con Spotify: vuelve a entrar en stats.fm.`;
    const recent = await read('/streams/recent').catch(() => ({ items: [] }));
    const last = recent.items && recent.items[0];
    if (!last || !last.track) return `${intro} Todavía no tiene canciones registradas a la vista.`;
    return `${intro} Su última canción registrada es «${last.track.name}», del ${new Date(last.endTime).toLocaleDateString('es')}. Si no la escuchaste tú, es el perfil de otra persona.`;
  } catch (error) {
    return /stats\.fm|Custom url/.test(error.message) ? error.message : 'No se pudo consultar stats.fm.';
  }
}

/* stats.fm va primero porque responde en el momento. ListenBrainz queda de respaldo. */
async function refreshListening() {
  const { statsUser, listenUser } = settings();
  if (!statsUser) spotify.statsNote = '';
  if (!statsUser) return refreshListenBrainz();
  ticket += 1;
  const mine = ticket;
  const current = () => mine === ticket && spotify.listening && settings().statsUser === statsUser;
  try {
    const playback = await requestStats(statsUser);
    if (!current()) return undefined;
    spotify.statsNote = playback ? '' : 'stats.fm responde, pero no informa ninguna canción sonando en ese perfil.';
    if (!playback && listenUser) return refreshListenBrainz();
    Object.assign(spotify, { playback, source: 'stats.fm', before: null, error: '', loaded: true });
  } catch (error) {
    if (!current()) return undefined;
    spotify.statsNote = /stats\.fm/.test(error.message) ? error.message : 'No se pudo consultar stats.fm.';
    if (listenUser) return refreshListenBrainz();
    spotify.error = spotify.statsNote;
  }
  changed();
  return undefined;
}

/* Canción actual según ListenBrainz. */
async function refreshListenBrainz() {
  const user = settings().listenUser;
  ticket += 1;
  const mine = ticket;
  const current = () => mine === ticket && spotify.listening && settings().listenUser === user;
  try {
    /* ListenBrainz consulta Spotify cada cierto tiempo: si no tiene la canción actual, se muestra la última. */
    const now = await requestListen(user, 'playing-now');
    const listen = now || await lastListen(user);
    if (!current()) return;
    const age = now || !listen ? 0 : Math.max(0, Date.now() - listen.listened_at * 1000);
    const track = listen && age < RECENT_MS ? listen.track_metadata : null;
    spotify.before = listen && !track ? { title: listen.track_metadata.track_name, minutes: Math.round(age / 60000) } : null;
    const extra = (track && track.additional_info) || {};
    const link = [extra.spotify_id, extra.origin_url].find((url) => /^https:\/\/open\.spotify\.com\//.test(url)) || '';
    const image = await coverOf(link);
    if (!current()) return;
    spotify.playback = track ? {
      id: link, title: track.track_name, artist: track.artist_name, image, duration: 0, progress: 0, playing: Boolean(now), minutes: Math.round(age / 60000), device: '', at: Date.now()
    } : null;
    spotify.source = 'ListenBrainz';
    spotify.error = '';
    spotify.loaded = true;
  } catch (error) {
    if (!current()) return;
    spotify.error = /ListenBrainz/.test(error.message) ? error.message : 'No se pudo consultar la canción.';
  }
  changed();
}

export function resetListening() {
  lastListenAfter = 0;
  ticket += 1;
  lastPoll = 0;
  Object.assign(spotify, { playback: null, error: '', loaded: false, silent: false, statsNote: '', before: null });
  changed();
}

export async function refreshPlayback() {
  if (!spotify.connected) return;
  ticket += 1;
  const mine = ticket;
  try {
    const response = await request('GET', '?additional_types=track,episode');
    const data = response.status === 204 ? null : await response.json();
    if (mine !== ticket || !spotify.connected) return;
    const playback = data ? readPlayback(data) : null;
    spotify.silent = !playback;
    spotify.report = playback ? 'Spotify informó la canción.' : 'Spotify respondió que no hay nada sonando.';
    if (spotify.listening) {
      await refreshListening();
      return;
    }
    spotify.playback = playback;
    spotify.error = '';
    spotify.loaded = true;
  } catch (error) {
    if (mine !== ticket) return;
    spotify.silent = true;
    spotify.report = error.message;
    if (spotify.listening) {
      await refreshListening();
      return;
    }
    spotify.error = error.message;
  }
  changed();
}

async function command(method, path) {
  ticket += 1; // descarta una consulta anterior que aún no llegó
  try {
    await request(method, path);
    spotify.error = '';
  } catch (error) {
    spotify.error = error.message;
    bus.emit('spotify-error', error.message);
    changed();
    return;
  }
  await new Promise((resolve) => setTimeout(resolve, 450)); // Spotify tarda un instante en reflejar el cambio
  await refreshPlayback();
}

export const spotifyControls = {
  toggle() {
    const { playback } = spotify;
    const playing = Boolean(playback && playback.playing);
    if (playback) {
      spotify.playback = { ...playback, progress: spotify.progress, at: Date.now(), playing: !playing };
      changed();
    }
    return command('PUT', playing ? '/pause' : '/play');
  },
  next: () => command('POST', '/next'),
  prev: () => command('POST', '/previous')
};

/* ---------- Sincronización ---------- */
/* Solo se consulta mientras hay una pantalla que muestra la canción. */
let isVisible = () => false;
let lastPoll = 0;
let askedAt = 0; // última consulta a la API de Spotify

export function watchPlayback(visible) {
  isVisible = visible;
  setInterval(() => {
    if (!(spotify.connected || spotify.listening) || document.visibilityState !== 'visible' || !isVisible() || !navigator.onLine) return;
    const { playback } = spotify;
    const ended = playback && playback.playing && playback.duration > 0 && spotify.progress >= playback.duration;
    const wait = !spotify.listening ? POLL_MS : settings().statsUser ? STATS_POLL_MS : LISTEN_POLL_MS;
    if (Date.now() - lastPoll < (ended && !spotify.error ? (spotify.listening ? 4000 : 1500) : wait)) return;
    lastPoll = Date.now();
    const asks = spotify.connected && Date.now() >= pausedUntil && (!spotify.listening || Date.now() - askedAt >= SILENT_POLL_MS);
    if (asks) {
      askedAt = Date.now();
      refreshPlayback();
    } else if (spotify.listening) {
      refreshListening();
    }
  }, 500);
  document.addEventListener('visibilitychange', () => {
    lastPoll = 0;
    askedAt = 0;
  });
  bus.on('view', () => { lastPoll = 0; });
}
