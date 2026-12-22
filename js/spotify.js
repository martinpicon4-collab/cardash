/* CarDash: Spotify. Muestra y controla lo que suena en la cuenta del usuario con la API web oficial.
   El acceso usa PKCE: no hay servidor ni clave secreta, y los permisos se guardan solo en el iPhone. */

import { bus, store, settings } from './config.js';

const AUTH_URL = 'https://accounts.spotify.com/authorize';
const TOKEN_URL = 'https://accounts.spotify.com/api/token';
const API_URL = 'https://api.spotify.com/v1/me/player';
const SCOPES = 'user-read-playback-state user-modify-playback-state';
const POLL_MS = 5000;

export const spotify = {
  playback: null, // {id, title, artist, image, url, duration, progress, playing, device, at}
  error: '',
  loaded: false,

  get connected() { return Boolean(store.get('spotifySession')); },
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
  Object.assign(spotify, { playback: null, error: '', loaded: false });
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
  saveSession(data, login.clientId);
  Object.assign(spotify, { error: '', loaded: false });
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
    if (/PREMIUM/i.test(detail)) throw new Error('Spotify solo permite controlar la música con una cuenta Premium.');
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

export async function refreshPlayback() {
  if (!spotify.connected) return;
  ticket += 1;
  const mine = ticket;
  try {
    const response = await request('GET', '?additional_types=track,episode');
    const data = response.status === 204 ? null : await response.json();
    if (mine !== ticket || !spotify.connected) return;
    spotify.playback = data ? readPlayback(data) : null;
    spotify.error = '';
    spotify.loaded = true;
  } catch (error) {
    if (mine !== ticket) return;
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

export function watchPlayback(visible) {
  isVisible = visible;
  setInterval(() => {
    if (!spotify.connected || document.visibilityState !== 'visible' || !isVisible() || !navigator.onLine || Date.now() < pausedUntil) return;
    const { playback } = spotify;
    const ended = playback && playback.playing && playback.duration > 0 && spotify.progress >= playback.duration;
    if (Date.now() - lastPoll < (ended ? 1500 : POLL_MS)) return;
    lastPoll = Date.now();
    refreshPlayback();
  }, 500);
  document.addEventListener('visibilitychange', () => { lastPoll = 0; });
  bus.on('view', () => { lastPoll = 0; });
}
