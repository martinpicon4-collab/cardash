/* CarDash: une los módulos con el marco, los servicios y el mapa. */

import { APPS, bus, store, settings, saveSetting, cleanStatsUser, uid, exportBackup, importBackup, factoryReset } from './config.js';
import { appTile, symbol } from './icons.js';
import {
  $, h, fill, button, toast, modal, formatTime, applyTheme, showGps, startShell, showModule, showMain, setTabs, setActions, currentView, appLabel
} from './shell.js';
import {
  POIS, cachedWeather, getWeather, haversine, links, maneuverIcon, openLink, parseIcs, parseVcf, radio, searchPlaces, searchPoi, voice, wakeLock, weatherInfo, cleanPhone
} from './services.js';
import { connectSpotify, describeStats, disconnectSpotify, finishLogin, refreshPlayback, resetListening, spotify, spotifyControls, watchPlayback } from './spotify.js';
import { formatDistance, formatDuration, gps, nav, resetTrip, road, speedIn, tripStats, turnAround } from './map.js';
import { mapView, saveFonts } from './mapview.js';
import { inZone, loadZone, searchZone, zoneState } from './zona.js';

/* ---------- Utilidades ---------- */
const plain = (text) => text.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[¿?¡!.,;:]/g, ' ').replace(/\s+/g, ' ').trim();
const capital = (text) => text.charAt(0).toUpperCase() + text.slice(1);
const empty = (text) => h('p', { class: 'empty' }, text);
const title = (text) => h('h2', { class: 'section' }, text);
const iconButton = (label, icon, onclick, kind) => button({ label, icon, onclick, kind, iconOnly: true });
const number = (value, digits = 0) => value.toLocaleString('es', { maximumFractionDigits: digits });

function dayLabel(date) {
  const start = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const days = Math.round((start(date) - start(new Date())) / 86400000);
  if (days === 0) return 'Hoy';
  if (days === 1) return 'Mañana';
  if (days === -1) return 'Ayer';
  return capital(date.toLocaleDateString('es', { weekday: 'short', day: 'numeric', month: 'short' }));
}

/* Agrupa las suscripciones de un módulo y las corta al salir. */
function subscriptions(list) {
  const stops = list.map(([name, handler]) => bus.on(name, handler));
  return () => stops.forEach((stop) => stop());
}

function pickFile(accept, onText) {
  const input = h('input', { type: 'file', accept });
  input.addEventListener('change', async () => {
    const [file] = input.files;
    input.remove();
    if (!file) return;
    if (file.size > 15 * 1024 * 1024) {
      toast('El archivo supera los 15 MB.');
      return;
    }
    try {
      onText(await file.text());
    } catch (error) {
      toast('No se pudo leer el archivo.');
    }
  });
  document.body.append(input);
  input.click();
}

async function confirmDelete(what) {
  return Boolean(await modal({ title: `¿Eliminar ${what}?`, text: 'Esta acción no se puede deshacer.', confirm: 'Eliminar', danger: true }));
}

const removeRow = (key, id) => store.update(key, (rows) => rows.filter((row) => row.id !== id));
const upsert = (key, row) => store.update(key, (rows) => {
  const index = rows.findIndex((r) => r.id === row.id);
  if (index < 0) rows.push(row);
  else rows[index] = { ...rows[index], ...row };
});

/* ---------- Lugares y navegación ---------- */
const PLACE_NAMES = { home: 'Casa', work: 'Trabajo' };

/* Busca una dirección y deja elegir entre los resultados. Devuelve el lugar o null. */
async function findPlace(heading, initial = '') {
  let query = initial;
  for (;;) {
    const form = await modal({
      title: heading,
      text: gps.position ? 'Escribe una dirección, o deja el campo vacío para usar tu ubicación actual.' : 'Escribe una dirección con ciudad.',
      fields: [{ name: 'query', label: 'Dirección o lugar', value: query, required: !gps.position }],
      confirm: 'Buscar'
    });
    if (!form) return null;
    query = form.query;
    if (!query) return { id: uid(), name: 'Ubicación guardada', address: 'Guardada desde el GPS', lat: gps.position.lat, lon: gps.position.lon };
    try {
      toast('Buscando…');
      const places = await searchPlaces(query, gps.last);
      if (!places.length) {
        toast('Sin resultados. Prueba con otra dirección.');
        continue;
      }
      const choice = await modal({
        title: 'Elige el resultado',
        fields: [{ name: 'index', label: 'Resultados', options: places.map((p, i) => [String(i), `${p.name}, ${p.address}`.slice(0, 120)]) }],
        confirm: 'Usar este lugar'
      });
      if (choice) return places[Number(choice.index)];
    } catch (error) {
      toast(error.message);
      return null;
    }
  }
}

async function setFixedPlace(kind) {
  const place = await findPlace(`Guardar ${PLACE_NAMES[kind]}`);
  if (!place) return null;
  const saved = { ...place, address: place.address ? `${place.name}, ${place.address}` : place.name, name: PLACE_NAMES[kind] };
  store.update('places', (places) => { places[kind] = saved; });
  toast(`${PLACE_NAMES[kind]} quedó guardada en este iPhone.`.replace('Trabajo quedó guardada', 'Trabajo quedó guardado'));
  return saved;
}

/* Navega con la app elegida en Ajustes. Waze recibe las coordenadas y empieza a guiar de inmediato. */
function navigateTo(place) {
  if (settings().guide === 'waze') {
    openLink(links.waze(place));
    return;
  }
  startGuide(place);
}

/* La voz debe empezar con un toque: iOS no deja hablar a una web que nadie ha tocado. */
function startGuide(place) {
  if (settings().voiceGuide) voice.speak('Calculando la ruta');
  if (nav.destination !== place) nav.choose(place);
  nav.start(); // antes de cambiar de pantalla: al salir de Mapas se descarta un destino sin iniciar
  mapView.recenter();
  showMain('dash');
}

async function goFixed(kind) {
  const place = store.get('places')[kind] || await setFixedPlace(kind);
  if (place) navigateTo(place);
}

async function goToText(text) {
  const places = await searchPlaces(text, gps.last);
  if (!places.length) throw new Error(`No encontré ${text}.`);
  navigateTo(places[0]);
  return places[0];
}

/* ---------- Música ---------- */
/* Los botones controlan la radio activa, luego Spotify si está conectado y, si no, llaman al Atajo configurado. */
function runShortcut(kind) {
  const name = settings().shortcuts[kind];
  if (!name) {
    toast('Falta el nombre del Atajo. Escríbelo en Ajustes.');
    return;
  }
  openLink(links.shortcut(name));
}

const media = {
  toggle() {
    if (radio.active) radio.stop();
    else if (spotify.connected && !spotify.listening) spotifyControls.toggle();
    else if (radio.station) radio.play();
    else runShortcut('play');
  },
  next() {
    if (radio.active) radio.skip(1);
    else if (spotify.connected && !spotify.listening) spotifyControls.next();
    else runShortcut('next');
  },
  prev() {
    if (radio.active) radio.skip(-1);
    else if (spotify.connected && !spotify.listening) spotifyControls.prev();
    else runShortcut('prev');
  }
};

/* Las normas de Spotify no permiten manejar su API por voz: esos comandos usan la radio o los Atajos. */
const voiceMedia = {
  play: () => { if (!radio.active) runShortcut('play'); },
  pause: () => (radio.active ? radio.stop() : runShortcut('play')),
  next: () => (radio.active ? radio.skip(1) : runShortcut('next')),
  prev: () => (radio.active ? radio.skip(-1) : runShortcut('prev'))
};

const transport = (actions, playing) => h('div', { class: 'transport' },
  h('button', { 'aria-label': 'Anterior', onclick: actions.prev }, symbol('next', { mirror: true })),
  h('button', { class: 'main', 'aria-label': playing ? 'Pausar' : 'Reproducir', onclick: actions.toggle }, symbol(playing ? 'pause' : 'play')),
  h('button', { 'aria-label': 'Siguiente', onclick: actions.next }, symbol('next')));

const radioStatus = () => ({ stop: 'Radio detenida', loading: 'Conectando…', playing: 'En directo', error: radio.error })[radio.state];

/* ---------- Teléfono y mensajes ---------- */
function call(phone, name = '') {
  if (!cleanPhone(phone)) {
    toast('Escribe un número para llamar.');
    return;
  }
  addRecent(phone, name, 'llamada');
  openLink(links.call(phone));
}

function addRecent(phone, name, type) {
  store.update('recents', (rows) => [{ id: uid(), phone, name, type, at: new Date().toISOString() }, ...rows].slice(0, 30));
}

async function editContact(contact) {
  const values = await modal({
    title: contact ? 'Editar contacto' : 'Nuevo contacto',
    fields: [
      { name: 'name', label: 'Nombre', value: contact ? contact.name : '', required: true },
      { name: 'phone', label: 'Teléfono (con +código de país para WhatsApp)', type: 'tel', value: contact ? contact.phone : '', required: true },
      { name: 'favorite', label: 'Mostrar en Favoritos', options: [['si', 'Sí'], ['no', 'No']], value: !contact || contact.favorite ? 'si' : 'no' }
    ],
    validate: (v) => (cleanPhone(v.phone) ? '' : 'El teléfono no contiene números.')
  });
  if (values) upsert('contacts', { id: contact ? contact.id : uid(), name: values.name, phone: values.phone, favorite: values.favorite === 'si' });
}

function importContacts() {
  pickFile('.vcf,text/vcard,text/x-vcard', (text) => {
    const found = parseVcf(text);
    if (!found.length) {
      toast('El archivo no contiene contactos con teléfono.');
      return;
    }
    const key = (c) => cleanPhone(c.phone).slice(-9);
    let added = 0;
    store.update('contacts', (rows) => {
      const known = new Set(rows.map(key));
      found.forEach((contact) => {
        if (known.has(key(contact))) return;
        known.add(key(contact));
        rows.push(contact);
        added += 1;
      });
    });
    toast(added ? `${added} contactos importados. Marca con la estrella tus favoritos.` : 'Esos contactos ya estaban guardados.');
  });
}

const sortedContacts = () => store.get('contacts').sort((a, b) => a.name.localeCompare(b.name, 'es'));

function telefono(body) {
  let tab = store.get('contacts').some((c) => c.favorite) ? 'favoritos' : 'teclado';
  let dialed = '';

  const contactRow = (contact) => h('div', { class: 'item' },
    h('button', { class: 'main', onclick: () => call(contact.phone, contact.name) }, h('b', { class: 'ellipsis' }, contact.name), h('span', { class: 'muted small num' }, contact.phone)),
    h('button', {
      class: 'btn icon', 'aria-label': contact.favorite ? `Quitar ${contact.name} de favoritos` : `Marcar ${contact.name} como favorito`, 'aria-pressed': String(contact.favorite),
      style: contact.favorite ? 'color:#D08700' : '', onclick: () => upsert('contacts', { id: contact.id, favorite: !contact.favorite })
    }, symbol('star')),
    iconButton(`Editar ${contact.name}`, 'edit', () => editContact(contact)),
    iconButton(`Eliminar ${contact.name}`, 'trash', async () => { if (await confirmDelete(contact.name)) removeRow('contacts', contact.id); }, 'danger'),
    iconButton(`Llamar a ${contact.name}`, 'phone', () => call(contact.phone, contact.name), 'call'));

  const draw = () => {
    if (tab === 'teclado') {
      const display = h('div', { class: 'number', 'aria-live': 'polite' }, dialed || h('span', { class: 'muted', style: 'font-size:18px;font-weight:500' }, 'Marca un número'));
      const press = (key) => { dialed += key; draw(); };
      fill(body, h('div', { class: 'keypad' },
        h('div', { class: 'side' }, display,
          h('div', { class: 'wrap' },
            button({ label: 'Llamar', icon: 'phone', kind: 'call', onclick: () => call(dialed) }),
            iconButton('Borrar', 'backspace', () => { dialed = dialed.slice(0, -1); draw(); }),
            iconButton('Prefijo +', 'plus', () => { if (!dialed) press('+'); }))),
        h('div', { class: 'keys' }, ['1', '2', '3', '4', '5', '6', '7', '8', '9', '*', '0', '#'].map((key) => h('button', { class: 'btn', onclick: () => press(key) }, key)))));
      return;
    }
    if (tab === 'recientes') {
      const recents = store.get('recents');
      fill(body, recents.length
        ? h('div', { class: 'list' }, recents.map((r) => h('div', { class: 'item' },
          symbol(r.type === 'llamada' ? 'phone' : 'message'),
          h('button', { class: 'main', onclick: () => call(r.phone, r.name) }, h('b', { class: 'ellipsis' }, r.name || r.phone),
            h('span', { class: 'muted small' }, `${capital(r.type)} · ${dayLabel(new Date(r.at))} ${formatTime(new Date(r.at))}`)),
          iconButton(`Llamar a ${r.name || r.phone}`, 'phone', () => call(r.phone, r.name), 'call'))))
        : empty('Aquí aparecen las llamadas y mensajes que inicies desde CarDash. El historial del iPhone no es accesible para una web.'));
      return;
    }
    const contacts = sortedContacts().filter((c) => tab === 'contactos' || c.favorite);
    fill(body, contacts.length ? h('div', { class: 'list' }, contacts.map(contactRow))
      : empty(tab === 'favoritos' ? 'Todavía no hay favoritos. Agrega un contacto con + o importa un archivo .vcf.' : 'No hay contactos guardados. Agrega uno con + o importa un archivo .vcf.'));
  };

  setTabs([['favoritos', 'Favoritos'], ['contactos', 'Todos'], ['recientes', 'Recientes'], ['teclado', 'Teclado']], tab, (id) => { tab = id; draw(); });
  setActions(iconButton('Importar contactos .vcf', 'upload', importContacts), iconButton('Nuevo contacto', 'plus', () => editContact()));
  draw();
  return subscriptions([['data:contacts', draw], ['data:recents', draw]]);
}

function mensajes(body) {
  let phone = '';
  let name = '';
  const contacts = sortedContacts().sort((a, b) => Number(b.favorite) - Number(a.favorite));
  const text = h('textarea', { rows: 3, placeholder: 'Escribe o usa el micrófono del teclado para dictar', 'aria-label': 'Mensaje' });
  const to = h('select', {
    'aria-label': 'Destinatario',
    onchange: () => {
      const contact = contacts.find((c) => c.id === to.value);
      phone = contact ? contact.phone : '';
      name = contact ? contact.name : '';
      manual.hidden = to.value !== 'otro';
    }
  }, h('option', { value: '' }, contacts.length ? 'Elige un contacto' : 'Sin contactos guardados'),
  contacts.map((c) => h('option', { value: c.id }, c.name)), h('option', { value: 'otro' }, 'Otro número'));
  const manual = h('input', { type: 'tel', placeholder: 'Número', 'aria-label': 'Número', hidden: true, oninput: () => { phone = manual.value; name = ''; } });

  const send = (kind) => {
    if (!cleanPhone(phone)) return toast('Elige un contacto o escribe un número.');
    if (!text.value.trim()) return toast('Escribe un mensaje o elige una plantilla.');
    addRecent(phone, name, kind === 'sms' ? 'mensaje' : 'WhatsApp');
    return openLink(links[kind](phone, text.value.trim()));
  };

  const templates = h('div', { class: 'list' });
  const drawTemplates = () => fill(templates, ...store.get('templates').map((t) => h('div', { class: 'item' },
    h('button', { class: 'main', onclick: () => { text.value = t.text; } }, t.text),
    iconButton(`Eliminar plantilla: ${t.text}`, 'trash', async () => { if (await confirmDelete('esta plantilla')) removeRow('templates', t.id); }, 'danger'))));

  setActions(button({
    label: 'Plantilla', icon: 'plus',
    onclick: async () => {
      const values = await modal({ title: 'Nueva plantilla', fields: [{ name: 'text', label: 'Texto', type: 'textarea', value: text.value, required: true }] });
      if (values) upsert('templates', { id: uid(), text: values.text.slice(0, 300) });
    }
  }));
  fill(body, h('div', { class: 'grid2' },
    h('div', { class: 'stack' }, to, manual, text, h('div', { class: 'pair' },
      button({ label: 'Mensaje', kind: 'primary', onclick: () => send('sms') }),
      button({ label: 'WhatsApp', kind: 'call', onclick: () => send('whatsapp') }))),
    h('div', {}, title('Plantillas'), templates)));
  drawTemplates();
  return subscriptions([['data:templates', drawTemplates]]);
}

/* ---------- Música y Reproduciendo ---------- */
function musica(body) {
  const names = settings().shortcuts;
  fill(body, h('div', { class: 'player' },
    h('div', { class: 'art' }, appTile('musica')),
    h('div', {},
      h('h2', {}, 'Música del iPhone'),
      h('p', { class: 'muted' }, `Los botones abren Atajos: «${names.prev}», «${names.play}» y «${names.next}». Para volver, toca CarDash arriba a la izquierda.`),
      transport({ prev: () => runShortcut('prev'), toggle: () => runShortcut('play'), next: () => runShortcut('next') }, false),
      h('div', { class: 'wrap' },
        button({ label: 'Apple Music', onclick: () => openLink(links.applemusic()) }),
        button({ label: 'Spotify', onclick: () => openLink(links.spotify()) }),
        button({ label: 'YouTube Music', onclick: () => openLink(links.youtubemusic()) })))));
}

const agoText = (minutes) => (minutes < 60 ? `${Math.max(1, minutes)} min` : minutes < 1440 ? `${Math.floor(minutes / 60)} h` : `${Math.floor(minutes / 1440)} d`);
const clock = (ms) => `${Math.floor(ms / 60000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')}`;

/* Tarjeta «Ahora suena». Devuelve una función que la vuelve a dibujar y otra que solo mueve la barra de avance. */
function nowPlaying(host) {
  let bar = null;
  let elapsed = null;
  let art = null;
  let artUrl = '';

  const progress = () => {
    if (!bar || !spotify.playback) return;
    const { duration } = spotify.playback;
    elapsed.textContent = clock(spotify.progress);
    bar.style.transform = `scaleX(${duration ? spotify.progress / duration : 0})`;
  };

  const draw = () => {
    const onRadio = radio.active || (Boolean(radio.station) && !spotify.connected && !spotify.listening);
    const track = !onRadio && (spotify.connected || spotify.listening) ? spotify.playback : null;
    let heading = 'Música';
    let detail = 'Conecta Spotify para ver aquí lo que suena.';
    let action = () => openApp('musica');
    if (onRadio) {
      heading = radio.station.name;
      detail = radioStatus();
      action = () => openApp('radios');
    } else if (track) {
      heading = track.title;
      detail = track.artist;
      action = () => openLink(track.id || links.spotify());
    } else if (spotify.free && !spotify.listening) {
      heading = 'Tu Spotify es gratuito';
      detail = 'Spotify exige Premium para mostrar la canción.';
      action = openMusicSettings;
    } else if (spotify.connected || spotify.listening) {
      heading = spotify.error || !spotify.loaded ? 'Spotify' : spotify.listening ? 'Esperando la canción' : 'Nada en reproducción';
      detail = spotify.error || (!spotify.loaded ? 'Consultando…' : spotify.listening ? (spotify.statsNote ? spotify.statsNote : spotify.before ? `La última informada fue «${spotify.before.title}», hace ${agoText(spotify.before.minutes)}.` : settings().statsUser ? 'Pon una canción en Spotify. Tu perfil de stats.fm debe mostrar lo que escuchas.' : 'ListenBrainz puede tardar varios minutos.') : 'Si es gratuito, falta tu «Custom url» de stats.fm.');
      action = () => openLink(links.spotify());
    }

    /* La carátula se conserva entre consultas para que no parpadee. */
    if (track && track.image) {
      if (artUrl !== track.image) {
        artUrl = track.image;
        art = h('img', { src: track.image, alt: '' });
      }
    } else {
      artUrl = '';
      art = appTile(onRadio ? 'reproduciendo' : spotify.connected || spotify.listening || spotify.free ? 'spotify' : 'musica');
    }

    bar = null;
    if (track && track.duration) {
      bar = h('i');
      elapsed = h('span');
    }
    const brand = h('span', { class: 'brand' }, spotifyLogo(), 'Spotify');
    let foot = null;
    if (track) foot = h('div', { class: 'now-foot' }, brand, h('span', { class: 'muted ellipsis', role: 'status' }, spotify.error || track.device || (spotify.listening ? (track.playing ? `Vía ${spotify.source}` : spotify.source === 'stats.fm' ? 'En pausa' : `Anterior, hace ${agoText(track.minutes)}`) : '')));
    else if (!onRadio && spotify.free && !spotify.listening) foot = button({ label: 'Ver la canción gratis', kind: 'primary', onclick: openMusicSettings });
    else if (!onRadio && spotify.connected && spotify.loaded && !spotify.listening) foot = button({ label: 'Conectar stats.fm', kind: 'primary', onclick: openMusicSettings });
    else if (!onRadio && !spotify.connected && !spotify.listening) foot = button({ label: 'Conectar Spotify', kind: 'primary', onclick: startSpotify });

    host.classList.toggle('playing', radio.state === 'playing');
    fill(host, h('div', { class: 'now' },
      h('button', { class: 'now-top', onclick: action, 'aria-label': track ? `${heading}, ${detail}. Abrir en Spotify` : null },
        h('span', { class: 'now-art' }, art), h('span', { class: 'now-text' }, h('b', {}, heading), h('span', { class: 'muted' }, detail))),
      bar ? h('div', { class: 'now-time' }, elapsed, h('div', { class: 'now-bar' }, bar), h('span', {}, clock(track.duration))) : null,
      transport(media, onRadio ? radio.active : Boolean(track && track.playing)),
      foot));
    progress();
  };
  return { draw, progress };
}

function spotifyLogo() {
  const svg = appTile('spotify').querySelector('svg');
  svg.setAttribute('viewBox', '16 16 68 68');
  return svg;
}

/* Conecta Spotify, o lleva a Ajustes si falta el Client ID. */
function startSpotify() {
  if (settings().spotifyClientId) connectSpotify();
  else openMusicSettings();
}

function openMusicSettings() {
  openApp('ajustes');
  $('panel-tabs').children[2].click();
}

function reproduciendo(body) {
  const { draw, progress } = nowPlaying(body);
  draw();
  const timer = setInterval(progress, 500);
  const stop = subscriptions([['radio', draw], ['spotify', draw]]);
  return () => {
    clearInterval(timer);
    stop();
  };
}

/* ---------- Radios ---------- */
async function editStation(station) {
  const values = await modal({
    title: station ? 'Editar radio' : 'Nueva radio',
    fields: [
      { name: 'name', label: 'Nombre', value: station ? station.name : '', required: true },
      { name: 'url', label: 'Dirección del stream MP3 o AAC (https://…)', type: 'url', value: station ? station.url : 'https://', required: true }
    ],
    validate: ({ url }) => {
      try {
        return new URL(url).protocol === 'https:' ? '' : 'La dirección debe empezar por https://';
      } catch (error) {
        return 'La dirección no es válida.';
      }
    }
  });
  if (values) upsert('stations', { id: station ? station.id : uid(), name: values.name.slice(0, 80), url: values.url });
}

function radios(body) {
  const player = h('div', { class: 'stack' });
  const list = h('div', { class: 'list' });
  const volume = radio.canSetVolume
    ? h('label', { class: 'field' }, h('span', {}, 'Volumen'), h('input', { type: 'range', min: '0', max: '1', step: '0.05', value: String(radio.volume), oninput: (e) => { radio.volume = Number(e.target.value); } }))
    : h('p', { class: 'muted small' }, 'El volumen se ajusta con los botones del iPhone o del auto.');

  const drawPlayer = () => fill(player,
    h('b', { style: 'font-size:21px' }, radio.station ? radio.station.name : 'Elige una radio'),
    h('span', { class: 'muted', role: 'status' }, radio.station ? radioStatus() : 'Toca una estación de la lista.'),
    transport({ prev: () => radio.skip(-1), toggle: () => radio.toggle(), next: () => radio.skip(1) }, radio.active));

  const drawList = () => {
    const stations = store.get('stations');
    fill(list, ...(stations.length ? stations.map((s) => h('div', { class: `item ${radio.active && radio.station.id === s.id ? 'on' : ''}` },
      h('button', { class: 'main', onclick: () => radio.play(s) }, h('b', { class: 'ellipsis' }, s.name)),
      iconButton(`Editar ${s.name}`, 'edit', () => editStation(s)),
      iconButton(`Eliminar ${s.name}`, 'trash', async () => {
        if (!await confirmDelete(s.name)) return;
        if (radio.station && radio.station.id === s.id) {
          radio.stop();
          radio.station = null;
        }
        removeRow('stations', s.id);
      }, 'danger'))) : [empty('No hay radios guardadas. Agrega una con el botón +.')]));
  };
  const draw = () => { drawPlayer(); drawList(); };

  setActions(button({ label: 'Podcasts', onclick: () => openLink(links.podcasts()) }), iconButton('Nueva radio', 'plus', () => editStation()));
  fill(body, h('div', { class: 'grid2' }, list, h('div', { class: 'stack' }, player, volume)));
  draw();
  return subscriptions([['radio', draw], ['data:stations', draw]]);
}

/* ---------- Notas (Agenda y Mi Auto) ---------- */
function notesPanel(scope) {
  const list = h('div', { class: 'list' });
  const edit = async (note) => {
    const values = await modal({ title: note ? 'Editar nota' : 'Nueva nota', fields: [{ name: 'text', label: 'Nota', type: 'textarea', value: note ? note.text : '', required: true }] });
    if (values) upsert('notes', { id: note ? note.id : uid(), scope, text: values.text.slice(0, 4000), at: new Date().toISOString() });
  };
  const draw = () => {
    const notes = store.get('notes').filter((n) => n.scope === scope).sort((a, b) => b.at.localeCompare(a.at));
    fill(list, ...(notes.length ? notes.map((n) => h('div', { class: 'item' },
      h('button', { class: 'main', onclick: () => edit(n) }, h('span', { style: 'white-space:pre-wrap;overflow-wrap:anywhere' }, n.text), h('span', { class: 'muted small' }, dayLabel(new Date(n.at)))),
      iconButton('Eliminar nota', 'trash', async () => { if (await confirmDelete('esta nota')) removeRow('notes', n.id); }, 'danger'))) : [empty('No hay notas. Agrega una con el botón +.')]));
  };
  draw();
  return { list, draw, add: () => edit() };
}

/* ---------- Mi Auto ---------- */
const SERVICE_TYPES = ['Combustible', 'Aceite', 'Neumáticos', 'Frenos', 'Batería', 'Revisión', 'Seguro', 'Otro'];

async function editMaintenance(row) {
  const today = new Date();
  const local = new Date(today.getTime() - today.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  const amount = (v) => (v ? String(v) : '');
  const parse = (v) => Number(v.replace(',', '.'));
  const values = await modal({
    title: row ? 'Editar registro' : 'Nuevo registro',
    fields: [
      { name: 'type', label: 'Tipo', options: SERVICE_TYPES.map((t) => [t, t]), value: row ? row.type : SERVICE_TYPES[0] },
      { name: 'date', label: 'Fecha', type: 'date', value: row ? row.date : local, required: true },
      { name: 'odometer', label: 'Odómetro (km)', inputMode: 'decimal', value: row ? amount(row.odometer) : '' },
      { name: 'liters', label: 'Litros (solo combustible)', inputMode: 'decimal', value: row ? amount(row.liters) : '' },
      { name: 'cost', label: 'Costo', inputMode: 'decimal', value: row ? amount(row.cost) : '' },
      { name: 'note', label: 'Nota', value: row ? row.note : '' }
    ],
    validate: (v) => ([v.odometer, v.liters, v.cost].every((n) => !n || parse(n) >= 0) ? '' : 'Usa solo números en odómetro, litros y costo.')
  });
  if (!values) return;
  upsert('maintenance', {
    id: row ? row.id : uid(), type: values.type, date: values.date, note: values.note.slice(0, 300),
    odometer: parse(values.odometer || '0'), liters: parse(values.liters || '0'), cost: parse(values.cost || '0')
  });
}

/* Consumo entre la primera y la última carga: supone tanque lleno en cada una. */
function fuelEconomy(rows) {
  const loads = rows.filter((r) => r.type === 'Combustible' && r.odometer > 0 && r.liters > 0).sort((a, b) => a.odometer - b.odometer);
  if (loads.length < 2) return null;
  const km = loads[loads.length - 1].odometer - loads[0].odometer;
  const liters = loads.slice(1).reduce((sum, r) => sum + r.liters, 0);
  return km > 0 ? km / liters : null;
}

function auto(body) {
  let tab = 'viaje';
  let stopNotes = null;
  let stats = null;

  const drawStats = () => {
    if (!stats) return;
    const { distance, seconds, average, max } = tripStats();
    const { unit } = settings();
    const km = unit === 'mph' ? distance / 1609.344 : distance / 1000;
    const items = [
      [number(km, km < 100 ? 1 : 0), unit === 'mph' ? 'mi' : 'km', 'Distancia'],
      [seconds < 3600 ? String(Math.floor(seconds / 60)) : `${Math.floor(seconds / 3600)}:${String(Math.floor(seconds / 60) % 60).padStart(2, '0')}`, seconds < 3600 ? 'min' : 'h', 'Duración'],
      [String(speedIn(average)), unit, 'Media en movimiento'],
      [String(speedIn(max)), unit, 'Velocidad máxima']
    ];
    fill(stats, ...items.map(([value, suffix, label]) => h('div', {}, h('b', {}, value, h('small', {}, ` ${suffix}`)), h('span', {}, label))));
  };

  const drawMaintenance = () => {
    const rows = store.get('maintenance').sort((a, b) => b.date.localeCompare(a.date));
    const economy = fuelEconomy(rows);
    const spent = rows.reduce((sum, r) => sum + r.cost, 0);
    fill(body,
      rows.length ? h('p', { style: 'margin-bottom:8px;font-weight:600' }, [economy ? `Consumo: ${number(economy, 1)} km/L (${number(100 / economy, 1)} L/100 km)` : 'Registra dos cargas de tanque lleno con odómetro para ver el consumo', spent ? `Gasto total: ${number(spent)}` : ''].filter(Boolean).join(' · ')) : null,
      rows.length ? h('div', { class: 'list' }, rows.map((r) => h('div', { class: 'item' },
        h('button', { class: 'main', onclick: () => editMaintenance(r) }, h('b', {}, `${r.type}${r.note ? `: ${r.note}` : ''}`),
          h('span', { class: 'muted small' }, [new Date(`${r.date.slice(0, 10)}T12:00`).toLocaleDateString('es', { day: 'numeric', month: 'short', year: 'numeric' }), r.odometer && `${number(r.odometer)} km`, r.liters && `${number(r.liters, 2)} L`, r.cost && `Costo ${number(r.cost)}`].filter(Boolean).join(' · '))),
        iconButton('Eliminar registro', 'trash', async () => { if (await confirmDelete('este registro')) removeRow('maintenance', r.id); }, 'danger'))))
        : empty('Anota aquí cargas de combustible, cambios de aceite y revisiones. Se guarda solo en este iPhone.'));
  };

  const draw = () => {
    stats = null;
    stopNotes = null;
    if (tab === 'viaje') {
      stats = h('div', { class: 'stats' });
      const notes = notesPanel('auto');
      stopNotes = notes.draw;
      setActions(button({
        label: 'Reiniciar',
        onclick: async () => { if (await modal({ title: '¿Reiniciar el viaje?', text: 'La distancia, el tiempo y las velocidades vuelven a cero.', confirm: 'Reiniciar' })) resetTrip(); }
      }), iconButton('Nueva nota', 'plus', notes.add));
      fill(body, stats,
        h('p', { class: 'muted small', style: 'margin-top:6px' }, 'La distancia se mide mientras CarDash está en pantalla.'),
        title('Notas rápidas'), notes.list);
      drawStats();
    } else {
      setActions(button({ label: 'Registro', icon: 'plus', onclick: () => editMaintenance() }));
      drawMaintenance();
    }
  };

  setTabs([['viaje', 'Viaje'], ['libreta', 'Mantenimiento']], tab, (id) => { tab = id; draw(); });
  draw();
  const timer = setInterval(drawStats, 1000);
  const stop = subscriptions([
    ['trip', drawStats],
    ['data:notes', () => stopNotes && stopNotes()],
    ['data:maintenance', () => { if (tab === 'libreta') drawMaintenance(); }]
  ]);
  return () => { clearInterval(timer); stop(); };
}

/* ---------- Agenda ---------- */
const eventEnd = (event) => new Date(event.end || new Date(event.start).getTime() + 3600000);
const upcoming = () => store.get('events').filter((e) => eventEnd(e) >= new Date()).sort((a, b) => a.start.localeCompare(b.start));
const eventTime = (event) => `${dayLabel(new Date(event.start))}${event.allDay ? ', todo el día' : ` ${formatTime(new Date(event.start))}`}`;

async function goEvent(event) {
  try {
    toast('Buscando el lugar…');
    await goToText(event.location);
  } catch (error) {
    toast(error.message);
  }
}

async function editEvent(event) {
  const local = (date) => new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
  const start = event ? new Date(event.start) : new Date(Math.ceil((Date.now() + 1) / 3600000) * 3600000);
  const values = await modal({
    title: event ? 'Editar evento' : 'Nuevo evento',
    fields: [
      { name: 'title', label: 'Título', value: event ? event.title : '', required: true },
      { name: 'start', label: 'Fecha y hora', type: 'datetime-local', value: local(start), required: true },
      { name: 'location', label: 'Lugar (opcional)', value: event ? event.location : '' }
    ]
  });
  if (!values) return;
  const begin = new Date(values.start);
  const length = event && event.end ? new Date(event.end) - new Date(event.start) : 3600000;
  const moved = !event || begin.getTime() !== start.getTime();
  upsert('events', {
    id: event ? event.id : uid(), title: values.title.slice(0, 160), location: values.location.slice(0, 300), start: begin.toISOString(),
    end: new Date(begin.getTime() + length).toISOString(), allDay: Boolean(event && event.allDay && !moved), source: event ? event.source : ''
  });
}

function importCalendar() {
  pickFile('.ics,text/calendar', (text) => {
    const found = parseIcs(text);
    if (!found.length) {
      toast('El archivo no contiene eventos próximos.');
      return;
    }
    store.update('events', (rows) => {
      const sources = new Set(found.map((e) => e.source));
      return [...rows.filter((e) => !e.source || !sources.has(e.source)), ...found];
    });
    toast(`${found.length} eventos importados.`);
  });
}

function agenda(body) {
  let tab = 'eventos';
  let drawNotes = null;
  const drawEvents = () => {
    const events = upcoming();
    fill(body, events.length ? h('div', { class: 'list' }, events.slice(0, 100).map((e) => h('div', { class: 'item' },
      h('button', { class: 'main', onclick: () => editEvent(e) }, h('b', { class: 'ellipsis' }, e.title), h('span', { class: 'muted small ellipsis' }, [eventTime(e), e.location].filter(Boolean).join(' · '))),
      e.location ? button({ label: 'Ir', icon: 'route', kind: 'primary', onclick: () => goEvent(e) }) : null,
      iconButton(`Eliminar ${e.title}`, 'trash', async () => { if (await confirmDelete(e.title)) removeRow('events', e.id); }, 'danger'))))
      : empty('No hay eventos próximos. Agrega uno con + o importa un archivo .ics de tu calendario.'));
  };
  const draw = () => {
    drawNotes = null;
    if (tab === 'eventos') {
      setActions(iconButton('Importar calendario .ics', 'upload', importCalendar), iconButton('Nuevo evento', 'plus', () => editEvent()));
      drawEvents();
    } else {
      const notes = notesPanel('agenda');
      drawNotes = notes.draw;
      setActions(iconButton('Nueva nota', 'plus', notes.add));
      fill(body, notes.list);
    }
  };
  setTabs([['eventos', 'Eventos'], ['notas', 'Notas']], tab, (id) => { tab = id; draw(); });
  draw();
  return subscriptions([['data:events', () => { if (tab === 'eventos') drawEvents(); }], ['data:notes', () => drawNotes && drawNotes()]]);
}

/* ---------- Clima ---------- */
const round = (value) => (Number.isFinite(value) ? Math.round(value) : '–');
let weatherError = '';

async function refreshWeather(force = false) {
  if (!gps.last) {
    weatherError = gps.state === 'denied' ? 'Permite la ubicación para ver el clima.' : 'Esperando la ubicación…';
    bus.emit('weather');
    return;
  }
  try {
    await getWeather(gps.last, { force });
    weatherError = '';
  } catch (error) {
    weatherError = error.message;
  }
  bus.emit('weather');
}

function clima(body) {
  const draw = () => {
    const cache = cachedWeather();
    if (!cache) {
      fill(body, empty(weatherError || 'Cargando el clima…'));
      return;
    }
    const { current, daily } = cache.data;
    const info = weatherInfo(current.weather_code, current.is_day === 1);
    fill(body,
      h('div', { class: 'weather-now' }, symbol(info.icon), h('div', { class: 'temp num' }, `${round(current.temperature_2m)}°`),
        h('div', {}, h('b', { style: 'font-size:21px' }, info.label),
          h('p', { class: 'muted' }, `Sensación ${round(current.apparent_temperature)}° · Mín. ${round(daily.temperature_2m_min[0])}° · Máx. ${round(daily.temperature_2m_max[0])}°`),
          h('p', { class: 'muted' }, `Viento ${round(current.wind_speed_10m)} km/h · Lluvia ${number(current.precipitation || 0, 1)} mm · Humedad ${round(current.relative_humidity_2m)} %`))),
      h('div', { class: 'days' }, daily.time.map((day, i) => {
        const d = weatherInfo(daily.weather_code[i]);
        const rain = daily.precipitation_probability_max[i];
        return h('div', {}, h('b', {}, i === 0 ? 'Hoy' : capital(new Date(`${day}T12:00`).toLocaleDateString('es', { weekday: 'short' }))), symbol(d.icon),
          h('span', { class: 'num' }, `${round(daily.temperature_2m_min[i])}° / ${round(daily.temperature_2m_max[i])}°`), h('span', { class: 'muted small num' }, `Lluvia ${round(rain)} %`));
      })),
      h('p', { class: 'muted small', style: 'margin-top:14px' }, weatherError ? `${weatherError} ` : '', `Actualizado a las ${formatTime(new Date(cache.at))}. Datos: `, h('a', { href: 'https://open-meteo.com/', target: '_blank', rel: 'noopener' }, 'Open-Meteo')));
  };
  setActions(button({ label: 'Actualizar', onclick: () => refreshWeather(true) }));
  draw();
  refreshWeather();
  return subscriptions([['weather', draw]]);
}

/* ---------- Voz ---------- */
async function runCommand(raw) {
  const text = plain(raw);
  const has = (pattern) => new RegExp(`\\b(?:${pattern})\\b`).test(text);
  const later = (reply, action) => {
    setTimeout(action, 900);
    return reply;
  };
  if (!text) return 'No recibí ningún comando.';

  const open = text.match(/^(?:abre|abrir|abreme|pon|muestra|ve a la app)\s+(.+)$/);
  if (open) {
    const wanted = open[1].replace(/^(?:el|la|los|las|mi)\s+/, '');
    const app = APPS.find((a) => plain(a.label) === wanted || plain(appLabel(a.id)) === open[1] || plain(a.label).endsWith(` ${wanted}`))
      || APPS.find((a) => plain(a.label).includes(wanted) && wanted.length > 3);
    if (app) return later(`Abriendo ${appLabel(app.id)}`, () => openApp(app.id));
    if (wanted === 'dashboard') return later('Abriendo el Dashboard', () => showMain('dash'));
  }
  if (has('casa')) {
    const saved = store.get('places').home;
    return later(saved ? 'Vamos a casa' : 'Primero guarda la dirección de tu casa', () => goFixed('home'));
  }
  if (has('trabajo|oficina')) {
    const saved = store.get('places').work;
    return later(saved ? 'Vamos al trabajo' : 'Primero guarda la dirección de tu trabajo', () => goFixed('work'));
  }
  const dial = text.match(/^(?:llama|llamar|llamale|marca)(?:\s+al?)?\s+(.+)$/);
  if (dial) {
    const contact = store.get('contacts').find((c) => plain(c.name) === dial[1]) || store.get('contacts').find((c) => plain(c.name).includes(dial[1]));
    if (contact) return later(`Llamando a ${contact.name}`, () => call(contact.phone, contact.name));
    if (cleanPhone(dial[1]).length >= 3) return later('Llamando', () => call(dial[1]));
    return `No tengo guardado a ${dial[1]}.`;
  }
  const go = raw.trim().replace(/[.¡!¿?]/g, '').match(/^(?:navega(?:r)?|ir|ve|vamos|ll[eé]vame|ruta)\s+(?:al?|hacia|hasta)\s+(.+)$/i);
  if (go && plain(go[1]) !== 'inicio') {
    const place = store.get('places').favorites.find((p) => plain(p.name) === plain(go[1]));
    if (place) return later(`Vamos a ${place.name}`, () => navigateTo(place));
    const found = await goToText(go[1]);
    return `Vamos a ${found.name}`;
  }
  if (has('clima|tiempo hace|temperatura|llueve|lluvia')) {
    await refreshWeather();
    const cache = cachedWeather();
    if (!cache) return weatherError || 'No tengo datos del clima.';
    const { current, daily } = cache.data;
    return `${weatherInfo(current.weather_code).label}, ${round(current.temperature_2m)} grados. Máxima de ${round(daily.temperature_2m_max[0])}.`;
  }
  if (has('velocidad|rapido')) return gps.speed === null ? 'Todavía no tengo tu velocidad.' : `Vas a ${speedIn(gps.speed)} ${settings().unit === 'mph' ? 'millas' : 'kilómetros'} por hora.`;
  if (has('hora')) return `Son las ${formatTime(new Date())}.`;
  if (has('siguiente|proxima')) return later('Siguiente', voiceMedia.next);
  if (has('anterior')) return later('Anterior', voiceMedia.prev);
  if (has('pausa|pausar|para|deten|detener')) return later('Pausa', voiceMedia.pause);
  if (has('reproduce|reproducir|play|musica')) return later('Reproduciendo', voiceMedia.play);
  if (has('radio')) return later('Encendiendo la radio', () => radio.play());
  if (has('inicio|menu')) return later('Inicio', () => showMain('home'));
  return `No conozco el comando «${raw.trim()}».`;
}

function voz(body) {
  let stopListening = null;
  let alive = true;
  const reply = h('p', { class: 'reply', role: 'status' }, voice.canListen ? 'Toca el micrófono y habla.' : 'Escribe o dicta un comando.');
  const input = h('input', { type: 'text', placeholder: 'Escribe o dicta con el micrófono del teclado', 'aria-label': 'Comando', enterKeyHint: 'go' });

  const run = async (text) => {
    reply.textContent = `«${text}»`;
    let answer;
    try {
      answer = await runCommand(text);
    } catch (error) {
      answer = error.message;
    }
    voice.speak(answer);
    if (alive) reply.textContent = answer;
  };

  const mic = h('button', {
    class: 'mic', 'aria-label': 'Hablar', 'aria-pressed': 'false',
    onclick: () => {
      if (stopListening) {
        stopListening();
        return;
      }
      if (!voice.canListen) {
        input.focus();
        return;
      }
      window.speechSynthesis?.cancel();
      mic.setAttribute('aria-pressed', 'true');
      reply.textContent = 'Escuchando…';
      let heard = false;
      stopListening = voice.listen({
        onText: (text) => { heard = true; run(text); },
        onEnd: (problem) => {
          stopListening = null;
          mic.setAttribute('aria-pressed', 'false');
          if (alive && !heard) reply.textContent = problem;
        }
      });
    }
  }, symbol('mic'));

  const { siri } = settings().shortcuts;
  fill(body, h('div', { class: 'voice' }, mic, h('div', { class: 'stack' }, reply,
    h('form', {
      style: 'display:flex;gap:8px',
      onsubmit: (event) => {
        event.preventDefault();
        const text = input.value.trim();
        if (!text) return;
        input.value = '';
        input.blur();
        run(text);
      }
    }, input, h('button', { class: 'btn primary', type: 'submit' }, 'Enviar')),
    h('div', { class: 'wrap' }, ['Ir a casa', 'Clima', 'Velocidad', 'Hora', 'Siguiente', 'Pausa', 'Abrir Waze', 'Inicio'].map((c) => button({ label: c, onclick: () => run(c) })),
      siri ? button({ label: siri, icon: 'shortcut', onclick: () => openLink(links.shortcut(siri)) }) : button({ label: 'Atajos', icon: 'shortcut', onclick: () => openLink('shortcuts://') })))));
  return () => {
    alive = false;
    if (stopListening) stopListening();
  };
}

/* ---------- Mapas ---------- */
/* Tarjeta verde de maniobra, compartida por el Dashboard y Mapas. */
function drawManeuver(card) {
  const { progress } = nav;
  card.hidden = nav.state !== 'active' || !progress;
  if (card.hidden) return;
  const [name, options] = maneuverIcon(progress.step);
  fill(card, symbol(name, options),
    h('div', { class: 'dist' }, formatDistance(progress.toManeuver)),
    h('div', { class: 'what' }, progress.step.text),
    h('div', { class: 'eta' }, `Llegada ${formatTime(progress.arrival)} · ${formatDuration(progress.seconds)} · ${formatDistance(progress.remaining)}`));
}

/* Velocidad actual y límite de la calle, cuando el mapa lo conoce. */
function drawSpeed(box) {
  const limit = (nav.state === 'active' && nav.progress && nav.progress.limit) || road.limit;
  box.classList.toggle('over', Boolean(limit) && gps.speed !== null && gps.speed > limit + 5);
  fill(box, h('div', {}, h('b', {}, gps.speed === null ? '--' : String(speedIn(gps.speed))), h('span', {}, settings().unit)),
    limit ? h('i', { class: 'limit', 'aria-label': `Límite ${speedIn(limit)}` }, String(speedIn(limit))) : null);
}

const zonePercent = () => Math.floor((zoneState.saved / zoneState.total) * 100);

function zoneText() {
  const size = `${Math.round(zoneState.total / 1e6)} MB`;
  if (zoneState.ready) return `Región del Maule guardada en el iPhone (${size}).`;
  if (zoneState.busy) return zoneState.total ? `Guardando: ${zonePercent()} % de ${size}. Deja CarDash abierto.` : 'Preparando la descarga…';
  return zoneState.error || 'Falta guardar el mapa.';
}

function mapNote() {
  if (mapView.failed) return 'No se pudo cargar el mapa. Cierra y abre CarDash con conexión.';
  if (nav.state === 'loading') return 'Calculando la ruta…';
  if (nav.state === 'error') return nav.error;
  if (gps.state === 'denied') return 'Permite la ubicación en Ajustes del iPhone';
  if (gps.state !== 'fix') return 'Buscando GPS…';
  if (zoneState.busy && zoneState.total) return `Guardando el mapa: ${zonePercent()} %`;
  if (mapView.tilesFailed && !inZone(gps.position)) return navigator.onLine ? 'Parte del mapa no se pudo cargar' : 'Sin conexión: falta el mapa de esta zona';
  return '';
}

function mapOverlay() {
  const speed = h('div', { class: 'speed', 'aria-label': 'Velocidad actual' });
  const note = h('div', { class: 'map-note', role: 'status' });
  const card = h('div', { class: 'maneuver', hidden: true });
  const street = h('div', { class: 'street ellipsis' });
  const draw = () => {
    drawSpeed(speed);
    street.textContent = road.name;
    street.hidden = !road.name || gps.state !== 'fix';
    drawManeuver(card);
    note.textContent = mapNote();
    note.hidden = !note.textContent;
    if (!note.hidden) street.hidden = true;
  };
  const events = ['gps', 'gps-state', 'nav', 'nav-progress', 'network', 'map-tiles', 'road', 'zone', 'data:settings'].map((name) => [name, draw]);
  return { speed, note, street, card, draw, events };
}

const voiceButton = () => button({
  label: settings().voiceGuide ? 'Voz sí' : 'Voz no',
  onclick: () => {
    const on = !settings().voiceGuide;
    saveSetting('voiceGuide', on);
    if (on) voice.speak('Voz activada');
    else window.speechSynthesis?.cancel();
  }
});

function mapas(body) {
  let results = null; // null: sin búsqueda; lista: resultados
  let busy = '';
  let failure = '';
  let ticket = 0;
  let stepsOpen = false;
  body.classList.add('flush', 'view-map');
  $('panel-title').hidden = true;
  document.querySelector('.panel-head').hidden = true;

  const input = h('input', { type: 'search', placeholder: 'Buscar dirección o lugar', 'aria-label': 'Buscar dirección o lugar', enterKeyHint: 'search', oninput: () => suggest() });
  const chips = h('div', { class: 'chips' });
  const sheet = h('div', { class: 'nav-sheet' });
  const { speed, note, street, card, draw: drawOverlay, events } = mapOverlay();
  card.style.position = 'static';

  const search = async (task) => {
    ticket += 1;
    const mine = ticket;
    busy = 'Buscando…';
    failure = '';
    results = null;
    if (nav.state !== 'active') nav.cancel();
    draw();
    try {
      const places = await task();
      if (mine !== ticket) return;
      results = places;
      mapView.showPlaces(places, choose);
    } catch (error) {
      if (mine !== ticket) return;
      failure = error.message;
    }
    busy = '';
    draw();
  };

  /* Mientras se escribe, sugiere lugares de la zona guardada, sin usar la red. */
  const suggest = async () => {
    const text = input.value.trim();
    if (text.length < 3 || nav.state === 'active' || (gps.last && !inZone(gps.last))) return;
    ticket += 1;
    const mine = ticket;
    const places = await searchZone(text, gps.last).catch(() => []);
    if (mine !== ticket || !places.length) return;
    if (nav.destination) nav.cancel();
    results = places;
    busy = '';
    failure = '';
    draw();
  };

  const choose = (place) => {
    results = null;
    ticket += 1;
    input.blur();
    nav.choose(place);
    mapView.showPlaces([place], choose);
    mapView.showPlaces([], choose);
  };

  const clear = () => {
    ticket += 1;
    busy = '';
    failure = '';
    results = null;
    input.value = '';
    mapView.showPlaces([], choose);
    nav.cancel();
    mapView.recenter();
  };

  const placeRow = (place, icon, extra) => h('div', { class: 'item' }, symbol(icon),
    h('button', { class: 'main', onclick: () => choose(place) }, h('b', { class: 'ellipsis' }, place.name),
      h('span', { class: 'muted small ellipsis' }, [gps.position ? formatDistance(haversine(gps.position, place)) : '', place.address].filter(Boolean).join(' · '))), extra);

  const isFavorite = (place) => store.get('places').favorites.some((f) => haversine(f, place) < 30);

  const saveFavorite = async (place) => {
    const values = await modal({ title: 'Guardar favorito', fields: [{ name: 'name', label: 'Nombre', value: place.name, required: true }] });
    if (!values) return;
    store.update('places', (places) => { places.favorites.push({ ...place, id: uid(), name: values.name.slice(0, 80) }); });
    toast('Guardado en Favoritos.');
  };

  const drawSheet = () => {
    const { destination, state, route, progress } = nav;
    if (destination) {
      if (state === 'active') {
        fill(sheet,
          h('div', { class: 'item' }, h('div', { class: 'main' }, h('b', { class: 'ellipsis' }, destination.name)),
            button({ label: 'Fin', kind: 'danger', onclick: clear })),
          h('div', { class: 'open-in' },
            button({ label: 'Ruta', onclick: () => mapView.fitRoute() }),
            button({ label: stepsOpen ? 'Ocultar' : 'Pasos', onclick: () => { stepsOpen = !stepsOpen; drawSheet(); } }),
            voiceButton()),
          stepsOpen && h('div', { class: 'list' }, route.steps.slice(progress.index).map((step) => {
            const [name, options] = maneuverIcon(step);
            return h('div', { class: 'step' }, symbol(name, options), h('div', {}, step.text, step.distance ? h('div', { class: 'muted small' }, `Sigue ${formatDistance(step.distance)}`) : null));
          })));
        return;
      }
      fill(sheet,
        h('h2', {}, destination.name),
        h('p', { class: 'muted small' }, [gps.position ? `${formatDistance(haversine(gps.position, destination))} en línea recta` : '', destination.address].filter(Boolean).join(' · ')),
        state === 'error' ? h('p', { role: 'alert', style: 'color:var(--bad);font-weight:600;margin-top:6px' }, nav.error) : null,
        h('div', { class: 'wrap', style: 'margin-top:8px' },
          button({ label: state === 'loading' ? 'Calculando…' : 'Iniciar ruta', kind: 'primary', disabled: state === 'loading', onclick: () => startGuide(destination) }),
          isFavorite(destination) ? null : iconButton('Guardar en Favoritos', 'star', () => saveFavorite(destination)),
          iconButton('Cerrar', 'close', clear)),
        h('div', { class: 'open-in' },
          button({ label: 'Waze', onclick: () => openLink(links.waze(destination)) }),
          button({ label: 'Google', onclick: () => openLink(links.googlemaps(destination)) }),
          button({ label: 'Apple', onclick: () => openLink(links.applemaps(destination)) })));
      return;
    }
    if (busy || failure || results) {
      fill(sheet,
        h('div', { class: 'item' }, h('div', { class: 'main' }, h('b', { role: 'status' }, busy || failure || (results.length ? `${results.length} ${results.length === 1 ? 'resultado' : 'resultados'}` : 'Sin resultados'))), iconButton('Cerrar', 'close', clear)),
        results ? h('div', { class: 'list' }, results.map((p) => placeRow(p, 'pin'))) : null);
      return;
    }
    const { home, work, favorites } = store.get('places');
    const fixed = (kind, place, icon) => (place ? placeRow(place, icon)
      : h('div', { class: 'item' }, symbol(icon), h('button', { class: 'main', onclick: () => setFixedPlace(kind) }, h('b', {}, PLACE_NAMES[kind]), h('span', { class: 'muted small' }, 'Toca para guardar la dirección'))));
    fill(sheet, h('div', { class: 'list' }, fixed('home', home, 'house'), fixed('work', work, 'briefcase'),
      favorites.map((place) => placeRow(place, 'star', iconButton(`Eliminar ${place.name}`, 'trash', async () => {
        if (await confirmDelete(place.name)) store.update('places', (places) => { places.favorites = places.favorites.filter((f) => f.id !== place.id); });
      }, 'danger')))));
  };

  const follow = iconButton('Centrar en mi posición', 'gps', () => mapView.recenter());
  const drawFollow = () => follow.setAttribute('aria-pressed', String(mapView.follow));

  const searchBar = h('form', {
    class: 'nav-search',
    onsubmit: (event) => {
      event.preventDefault();
      const text = input.value.trim();
      if (text.length < 3) {
        toast('Escribe al menos 3 letras.');
        return;
      }
      input.blur();
      search(() => searchPlaces(text, gps.last));
    }
  }, input, h('button', { class: 'btn primary icon', type: 'submit', 'aria-label': 'Buscar' }, symbol('search')));

  chips.append(...POIS.map((poi) => button({
    label: poi.label, icon: poi.icon,
    onclick: () => {
      if (!gps.last) {
        toast('Falta la señal GPS para buscar cerca de ti.');
        return;
      }
      search(() => searchPoi(poi, gps.last));
    }
  })));

  let drawnStep = -1;
  const draw = () => {
    const active = nav.state === 'active';
    drawnStep = active ? nav.progress.index : -1;
    searchBar.hidden = active;
    chips.hidden = active || Boolean(nav.destination);
    drawOverlay();
    drawFollow();
    drawSheet();
  };

  const panel = h('div', { class: 'nav-panel' }, card, searchBar, chips, sheet);
  fill(body, panel, h('div', { class: 'map-tools' }, follow, iconButton('Acercar', 'plus', () => mapView.zoom(1)), iconButton('Alejar', 'minus', () => mapView.zoom(-1))), speed, street, note);
  mapView.mount(body, { offset: panel.offsetWidth + 10 });
  draw();

  const stop = subscriptions([
    ...events,
    ['nav', draw],
    ['nav-progress', () => { if (nav.progress && nav.progress.index !== drawnStep) draw(); }],
    ['data:places', draw],
    ['data:settings', drawSheet],
    ['map-follow', drawFollow]
  ]);
  return () => {
    ticket += 1;
    stop();
    mapView.showPlaces([], choose);
    if (nav.state === 'preview' || nav.state === 'error') nav.cancel();
    document.querySelector('.panel-head').hidden = false;
  };
}

/* ---------- Ajustes ---------- */
function ajustes(body) {
  let tab = 'apariencia';
  const row = (label, control, help) => h('div', { class: 'setting' }, h('div', { class: 'label' }, h('b', {}, label), help ? h('p', { class: 'muted small' }, help) : null), h('div', { class: 'control' }, control));
  const choice = (key, options) => {
    const buttons = options.map(([value, label]) => h('button', {
      'aria-pressed': String(settings()[key] === value),
      onclick: () => {
        saveSetting(key, value);
        buttons.forEach((b, i) => b.setAttribute('aria-pressed', String(options[i][0] === value)));
      }
    }, label));
    return h('div', { class: 'tabs', role: 'group' }, buttons);
  };
  const toggle = (key, label, onChange) => {
    const control = h('button', {
      class: 'switch', role: 'switch', 'aria-label': label, 'aria-checked': String(settings()[key]),
      onclick: () => {
        const value = !settings()[key];
        saveSetting(key, value);
        control.setAttribute('aria-checked', String(value));
        if (onChange) onChange(value);
      }
    });
    return control;
  };
  const textField = (label, value, onSave) => h('input', { type: 'text', value, 'aria-label': label, maxLength: 60, onchange: (e) => onSave(e.target.value.trim(), e.target) });

  const draw = () => {
    const current = settings();
    if (tab === 'apariencia') {
      const amount = h('span', { class: 'num', style: 'white-space:nowrap' }, `${current.dimmer} %`);
      fill(body, h('div', { class: 'list' },
        row('Tema', choice('theme', [['dia', 'Día'], ['noche', 'Noche'], ['auto', 'Auto']]), 'Auto usa Día de 07:00 a 19:30.'),
        row('Atenuador nocturno', h('div', { style: 'display:flex;align-items:center;gap:14px;width:100%' },
          h('input', {
            type: 'range', min: '0', max: '65', step: '5', value: String(current.dimmer), 'aria-label': 'Atenuador nocturno',
            oninput: (e) => { saveSetting('dimmer', Number(e.target.value)); amount.textContent = `${e.target.value} %`; }
          }), amount), 'Oscurece la pantalla solo con el tema Noche.'),
        row('Lado del dock', choice('dockSide', [['izquierda', 'Izquierda'], ['derecha', 'Derecha']])),
        row('Navegar con', choice('guide', [['cardash', 'CarDash'], ['waze', 'Waze']]), 'Para los eventos y los comandos de voz.'),
        row('Vista 3D', toggle('view3d', 'Vista 3D'), 'Desactívala para ver el mapa desde arriba.'),
        row('Indicaciones por voz', toggle('voiceGuide', 'Indicaciones por voz')),
        [0, 1, 2].map((slot) => row(`Dock, posición ${slot + 1}`, h('select', {
          'aria-label': `App del dock ${slot + 1}`,
          onchange: (e) => {
            const apps = settings().dockApps;
            apps[slot] = e.target.value;
            saveSetting('dockApps', apps);
          }
        }, APPS.map((app) => h('option', { value: app.id, selected: app.id === current.dockApps[slot] }, appLabel(app.id))))))));
    } else if (tab === 'conduccion') {
      const { home, work } = store.get('places');
      const place = (kind, value) => h('div', { class: 'wrap', style: 'justify-content:flex-end' },
        button({ label: value ? 'Cambiar' : 'Guardar', onclick: () => setFixedPlace(kind) }),
        value ? iconButton(`Borrar ${PLACE_NAMES[kind]}`, 'trash', async () => { if (await confirmDelete(PLACE_NAMES[kind])) store.update('places', (p) => { p[kind] = null; }); }, 'danger') : null);
      fill(body, h('div', { class: 'list' },
        row('Nombre de tu auto', textField('Nombre de tu auto', current.carName, (value, input) => {
          saveSetting('carName', value.slice(0, 20) || 'Mi Auto');
          input.value = settings().carName;
        }), 'Aparece bajo el ícono. Máximo 20 letras. Si incluye «VW» o «Volkswagen», el ícono muestra su logo.'),
        row('Unidad', choice('unit', [['km/h', 'km/h'], ['mph', 'mph']])),
        row('Hora', choice('hour12', [[false, '24 h'], [true, '12 h']])),
        row('Mantener la pantalla encendida', toggle('wakeLock', 'Mantener la pantalla encendida', (on) => wakeLock.set(on)), wakeLock.supported ? 'El modo de bajo consumo puede impedirlo.' : 'Este navegador no lo admite.'),
        row('Casa', place('home', home), home ? home.address : 'Sin dirección'),
        row('Trabajo', place('work', work), work ? work.address : 'Sin dirección'),
        row('Ubicación', button({ label: 'Reintentar GPS', onclick: () => gps.restart() }), { fix: 'GPS activo.', search: 'Buscando señal.', denied: 'Sin permiso. Actívalo en Ajustes del iPhone, Privacidad, Localización, Sitios web de Safari.', off: 'Inactivo.' }[gps.state])));
    } else if (tab === 'musica') {
      const field = (key, label, help) => row(label, textField(label, current.shortcuts[key], (value) => {
        store.update('settings', (s) => { s.shortcuts[key] = value; });
      }), help);
      const connected = spotify.connected;
      const statsHelp = h('span', { role: 'status' });
      const checkStats = async () => {
        const user = settings().statsUser;
        statsHelp.textContent = user ? 'Comprobando el perfil…' : 'Está en stats.fm, en Settings, Profile. No es tu «Display Name». También puedes pegar el enlace de tu perfil.';
        if (!user) return;
        const text = await describeStats(user);
        if (settings().statsUser === user) statsHelp.textContent = text;
      };
      checkStats();
      fill(body, title('Ver la canción con Spotify gratuito'), h('div', { class: 'list' },
        row('1. Entrar con tu Spotify', button({ label: 'Abrir stats.fm', onclick: () => openLink('https://stats.fm/') }), 'stats.fm es un servicio externo gratuito que lee qué suena en tu Spotify. Cualquiera que conozca tu usuario puede ver lo que tu perfil muestra.'),
        row('2. Mostrar la canción actual', null, 'En los ajustes de stats.fm, abre la privacidad y deja visible lo que escuchas ahora. Puedes ocultar todo lo demás.'),
        row('3. Tu «Custom url»', textField('Custom url de stats.fm', current.statsUser, (value, input) => {
          saveSetting('statsUser', cleanStatsUser(value));
          input.value = settings().statsUser;
          resetListening();
          checkStats();
        }), statsHelp)),
      title('Respaldo con ListenBrainz'), h('div', { class: 'list' },
        row('1. Crear la cuenta gratis', button({ label: 'Abrir ListenBrainz', onclick: () => openLink('https://listenbrainz.org/login/musicbrainz/') }), 'Opcional. Se usa cuando stats.fm no informa nada y puede tardar varios minutos. Las canciones que escuchas quedan públicas en tu perfil.'),
        row('2. Vincular Spotify', button({ label: 'Vincular', onclick: () => openLink('https://listenbrainz.org/settings/music-services/details/') }), 'En Spotify, elige la opción que registra lo que escuchas.'),
        row('3. Tu usuario', textField('Usuario de ListenBrainz', current.listenUser, (value) => {
          saveSetting('listenUser', value);
          resetListening();
        }), (spotify.listening && !current.statsUser && spotify.error) || 'Escríbelo igual que en ListenBrainz. Los botones de la música usan los Atajos de más abajo.')),
      title('Spotify Premium'), h('div', { class: 'list' },
        row('Client ID', textField('Client ID de Spotify', current.spotifyClientId, (value) => {
          saveSetting('spotifyClientId', value);
          draw();
        }), 'Lo obtienes al crear tu app en developer.spotify.com. Requiere Spotify Premium.'),
        row('Redirect URI', button({
          label: 'Copiar',
          onclick: async () => {
            try {
              await navigator.clipboard.writeText(spotify.redirectUri);
              toast('Dirección copiada.');
            } catch (error) {
              toast(spotify.redirectUri);
            }
          }
        }), `Regístrala idéntica en tu app de Spotify: ${spotify.redirectUri}`),
        row(connected ? 'Spotify está conectado' : 'Conexión', connected
          ? button({ label: 'Desconectar', kind: 'danger', onclick: disconnectSpotify })
          : button({ label: 'Conectar', kind: 'primary', disabled: !current.spotifyClientId, onclick: connectSpotify }), (!spotify.listening && spotify.error) || (connected ? 'Spotify pide renovar el permiso cada 180 días.' : 'Se abre la página de Spotify para dar permiso.')),
        spotify.report ? row('Última respuesta', null, spotify.report) : null,
        !connected && spotify.waitingLogin ? row('¿Spotify volvió a Safari?', button({ label: 'Pegar dirección', onclick: pasteLogin }), 'Copia la dirección completa de Safari y pégala aquí.') : null),
      title('Atajos'), h('p', { class: 'muted' }, 'Escribe cada nombre igual que en la app Atajos.'), h('div', { class: 'list' },
        field('play', 'Reproducir o pausar'), field('next', 'Siguiente'), field('prev', 'Anterior'),
        field('siri', 'Atajo del módulo Voz', 'Opcional. Por ejemplo, uno que use «Dictar texto».')));
    } else {
      fill(body, h('div', { class: 'list' },
        row('Actualizar CarDash', button({ label: 'Buscar', onclick: () => checkUpdate(true) }), 'Versión 1.5.1. Las versiones nuevas se instalan solas al abrir la app.'),
        row('Mapa sin conexión', zoneState.ready || zoneState.busy ? null : button({ label: 'Continuar', onclick: loadZone }), zoneText()),
        row('Exportar respaldo', button({ label: 'Exportar', onclick: saveBackup }), 'Incluye contactos y direcciones. Guárdalo en un lugar privado.'),
        row('Importar respaldo', button({
          label: 'Importar',
          onclick: () => pickFile('.json,application/json', async (text) => {
            if (!await modal({ title: '¿Importar el respaldo?', text: 'Reemplaza los datos actuales de CarDash.', confirm: 'Importar' })) return;
            try {
              importBackup(text);
              wakeLock.set(settings().wakeLock);
              toast('Respaldo importado.');
            } catch (error) {
              toast(error.message);
            }
          })
        })),
        row('Restablecer de fábrica', button({
          label: 'Restablecer', kind: 'danger',
          onclick: async () => {
            if (!await modal({ title: '¿Borrar todos los datos?', text: 'Se eliminan contactos, direcciones, eventos, notas y ajustes de este iPhone.', confirm: 'Borrar todo', danger: true })) return;
            factoryReset();
            window.location.reload();
          }
        }), 'Exporta un respaldo antes si quieres conservar algo.')),
      h('p', { class: 'muted small', style: 'margin-top:12px' }, 'CarDash 1.5.1. Proyecto personal, sin relación con Apple ni con las marcas de las apps que abre.'),
      h('p', { class: 'muted small', style: 'margin-top:6px' }, 'Mapa y calles: © colaboradores de OpenStreetMap (ODbL), © OpenMapTiles, OpenFreeMap y Overture Maps. Edificios: OpenStreetMap, Microsoft y Google Open Buildings (ODbL). Direcciones y nombres agregados: OpenAddresses (CC BY 4.0). Rutas fuera de la Región del Maule: OSRM. Mapa dibujado con MapLibre.'));
    }
  };

  setTabs([['apariencia', 'Apariencia'], ['conduccion', 'Conducción'], ['musica', 'Música'], ['datos', 'Datos']], tab, (id) => { tab = id; draw(); });
  draw();
  let wasConnected = spotify.connected;
  const redraw = () => { if (tab === 'conduccion') draw(); };
  const redrawSpotify = () => {
    if (tab === 'musica' && spotify.connected !== wasConnected) draw();
    wasConnected = spotify.connected;
  };
  return subscriptions([['data:places', redraw], ['gps-state', redraw], ['spotify', redrawSpotify], ['zone', () => { if (tab === 'datos') draw(); }]]);
}

async function completeLogin(address) {
  try {
    await finishLogin(address);
    toast('Spotify está conectado.');
    refreshPlayback();
  } catch (error) {
    toast(error.message);
  }
}

async function pasteLogin() {
  const values = await modal({ title: 'Terminar la conexión', fields: [{ name: 'address', label: 'Dirección que quedó en Safari', type: 'url', required: true }], confirm: 'Conectar' });
  if (values) await completeLogin(values.address);
}

/* Spotify vuelve a CarDash con ?code=… o ?error=… en la dirección. */
async function spotifyReturn() {
  const { href, search } = window.location;
  const params = new URLSearchParams(search);
  if (!params.has('state') || !(params.has('code') || params.has('error'))) return;
  if (!spotify.waitingLogin) {
    /* iOS abrió la vuelta en Safari, que no comparte datos con la app instalada. */
    const values = await modal({
      title: 'Falta un paso',
      text: 'Copia esta dirección. Luego abre CarDash desde su ícono, entra en Ajustes, Música, y toca «Pegar dirección».',
      fields: [{ name: 'address', label: 'Dirección', value: href }],
      confirm: 'Copiar',
      cancel: 'Cerrar'
    });
    window.history.replaceState(null, '', './');
    if (values) navigator.clipboard.writeText(href).then(() => toast('Dirección copiada.'), () => toast('No se pudo copiar.'));
    return;
  }
  window.history.replaceState(null, '', './');
  await completeLogin(href);
}

async function saveBackup() {
  const file = new File([exportBackup()], `cardash-respaldo-${new Date().toISOString().slice(0, 10)}.json`, { type: 'application/json' });
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try {
      await navigator.share({ files: [file] });
      return;
    } catch (error) {
      if (error.name === 'AbortError') return;
    }
  }
  const url = URL.createObjectURL(file);
  const anchor = h('a', { href: url, download: file.name });
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

/* ---------- Dashboard ---------- */
const dashMap = mapOverlay();

function drawDashWeather() {
  const cache = cachedWeather();
  if (!cache) {
    fill($('dash-weather'), symbol('w-partly'), h('span', { class: 'col' }, h('b', {}, 'Clima'), h('span', { class: 'muted small' }, weatherError || 'Cargando…')));
    return;
  }
  const { current, daily } = cache.data;
  const info = weatherInfo(current.weather_code, current.is_day === 1);
  fill($('dash-weather'), symbol(info.icon), h('span', { class: 'temp num' }, `${round(current.temperature_2m)}°`),
    h('span', { class: 'col' }, h('b', {}, info.label), h('span', { class: 'muted small num' }, `${round(daily.temperature_2m_min[0])}° / ${round(daily.temperature_2m_max[0])}°`),
      Date.now() - cache.at > 3600000 ? h('span', { class: 'muted small' }, `De las ${formatTime(new Date(cache.at))}`) : null));
}

const dashNow = nowPlaying($('dash-now'));

const whereTo = h('button', { class: 'where-to', onclick: () => openApp('mapas') }, symbol('search'), '¿A dónde vas?');
const endRoute = h('div', { class: 'end-route', hidden: true }, button({ label: 'Terminar ruta', kind: 'danger', onclick: () => nav.cancel() }));
const turnMap = h('div', { class: 'map-tools' }, iconButton('Girar el mapa', 'turn', turnAround));
const mapsCover = h('button', { style: 'position:absolute;inset:0;z-index:3', 'aria-label': 'Abrir Mapas', onclick: () => openApp('mapas') });

function drawDashMap() {
  if (currentView() !== 'dash') return;
  const guiding = nav.state === 'active' || nav.state === 'loading' || nav.state === 'error';
  whereTo.hidden = guiding;
  turnMap.hidden = guiding || gps.state !== 'fix' || (gps.speed || 0) >= 7;
  endRoute.hidden = !guiding;
  if (!$('dash-map').querySelector('.map-host')) {
    mapView.mount($('dash-map'), { bottom: 86 });
    mapView.recenter();
  }
  dashMap.draw();
}

function startDash() {
  $('dash-map').append(dashMap.card, turnMap, dashMap.speed, dashMap.street, dashMap.note, whereTo, endRoute, mapsCover);
  $('dash-weather').addEventListener('click', () => openApp('clima'));
  dashMap.events.forEach(([name]) => bus.on(name, drawDashMap));
  bus.on('view', (name) => {
    if (name !== 'dash') return;
    drawDashMap();
    drawDashWeather();
    dashNow.draw();
    refreshWeather();
  });
  bus.on('weather', drawDashWeather);
  bus.on('radio', dashNow.draw);
  bus.on('spotify', dashNow.draw);
  bus.on('data:settings', dashNow.draw);
  setInterval(() => { if (currentView() === 'dash') dashNow.progress(); }, 500);
}

/* ---------- Apertura de apps ---------- */
const MODULES = { telefono, musica, mapas, mensajes, reproduciendo, auto, radios, agenda, clima, voz, ajustes };

function openApp(id) {
  const app = APPS.find((a) => a.id === id);
  if (app.link) {
    const mapsApp = ['waze', 'googlemaps', 'applemaps'].includes(app.link);
    openLink(links[app.link](mapsApp ? nav.destination : undefined));
    return;
  }
  showModule(id, appLabel(id), MODULES[id]);
}

/* ---------- Actualizaciones ---------- */
/* iOS mantiene la app en memoria durante días. Al volver a ella se busca una versión nueva
   y, si no hay una ruta en curso, se aplica sola. */
const UPDATE_EVERY_MS = 60 * 1000;
let worker = null;
let checkedAt = 0;
let updateReady = false;

function applyUpdate() {
  if (!updateReady || document.visibilityState !== 'visible' || spotify.waitingLogin) return;
  if (nav.state !== 'idle' || radio.active || document.querySelector('#modal-root .modal')) return;
  updateReady = false;
  window.location.reload();
}

async function checkUpdate(asked = false) {
  if (!worker || (!asked && Date.now() - checkedAt < UPDATE_EVERY_MS)) return;
  checkedAt = Date.now();
  if (asked) toast('Buscando una versión nueva…');
  try {
    await worker.update();
    if (!asked) return;
    if (worker.installing || worker.waiting || updateReady) toast('Hay una versión nueva. Se abrirá en un momento.');
    else toast('Ya tienes la última versión.');
  } catch (error) {
    if (asked) toast('No se pudo comprobar. Revisa tu conexión.');
  }
}

function startUpdates() {
  if (!('serviceWorker' in navigator) || !window.isSecureContext) return;
  let known = Boolean(navigator.serviceWorker.controller);
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    updateReady = known; // la primera instalación no es una actualización
    known = true;
    applyUpdate();
  });
  navigator.serviceWorker.register('./sw.js', { updateViaCache: 'none' }).then((registration) => {
    worker = registration;
    checkUpdate();
  }, (error) => console.warn('Service worker no disponible:', error.message));
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return;
    checkUpdate();
    applyUpdate();
  });
  setInterval(applyUpdate, 5000);
}

/* ---------- Arranque ---------- */
async function safetyNotice() {
  if (store.get('safetyAck')) return;
  await modal({
    title: 'Tu atención, en el camino',
    text: 'Configura CarDash con el auto detenido y fija el iPhone en un soporte. No escribas ni leas mensajes mientras conduces. Respeta las normas de tránsito: la ruta y la velocidad son solo una referencia.',
    confirm: 'Entendido',
    cancel: ''
  });
  store.set('safetyAck', true);
}

async function start() {
  startShell(openApp);
  startDash();
  bus.on('gps-state', showGps);
  let firstFix = true;
  bus.on('gps', () => {
    if (!firstFix) return;
    firstFix = false;
    refreshWeather();
  });
  bus.on('say', (text) => { if (settings().voiceGuide) voice.speak(text); });
  bus.on('arrived', (name) => {
    toast(`Llegaste a ${name}.`);
    if (settings().voiceGuide) voice.speak(`Llegaste a ${name}`);
  });
  bus.on('network', (online) => { if (online && (currentView() === 'dash' || currentView() === 'clima')) refreshWeather(); });
  bus.on('radio', () => document.querySelectorAll('#pages [data-icon="reproduciendo"], #dock-apps [data-icon="reproduciendo"]')
    .forEach((tile) => tile.parentElement.classList.toggle('playing', radio.state === 'playing')));
  bus.on('data:safetyAck', applyTheme);

  startUpdates();
  watchPlayback(() => ['dash', 'reproduciendo'].includes(currentView()));
  bus.on('spotify-error', toast);
  await safetyNotice();
  wakeLock.set(settings().wakeLock);
  gps.start();
  /* El mapa de la zona se guarda completo en el iPhone para usarlo sin conexión. */
  navigator.storage?.persist?.().catch(() => undefined);
  saveFonts().then(loadZone);
  /* Si la descarga del mapa se cortó, sigue al volver la conexión o al abrir la app otra vez. */
  window.addEventListener('online', loadZone);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') loadZone(); });
  await spotifyReturn();
}

start();
