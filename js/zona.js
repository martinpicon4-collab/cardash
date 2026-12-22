/* CarDash: zona descargada (Región del Maule y sus bordes). Mapa, direcciones y rutas que funcionan sin conexión.
   Datos: OpenStreetMap y Overture Maps (calles y lugares), OpenAddresses (direcciones) y OpenFreeMap (mapa). */

import { bus } from './config.js';

/* Al renovar los archivos de data/, sube este número para descartar la copia anterior. */
const DATA_CACHE = 'datos-cardash-3';
const FILES = { calles: './data/maule/calles.bin', lugares: './data/maule/lugares.bin', mapa: './data/maule/mapa.bin' };
export const ZONE_BOX = { west: -72.9, south: -36.62, east: -70.25, north: -34.62 };

const RAD = Math.PI / 180;
const METERS = 6371008.8 * RAD; // metros por grado de latitud

export const inZone = (p, margin = 0) => Boolean(p) && p.lon > ZONE_BOX.west + margin && p.lon < ZONE_BOX.east - margin
  && p.lat > ZONE_BOX.south + margin && p.lat < ZONE_BOX.north - margin;

/* ---------- Descarga y copia local ---------- */
/* La primera vez se descarga; después se lee siempre de la copia guardada en el iPhone. */
export async function savedFile(path) {
  const url = new URL(path, document.baseURI).href;
  let cache = null;
  try {
    cache = await caches.open(DATA_CACHE);
    const hit = await cache.match(url);
    if (hit) return hit;
  } catch (error) {
    console.info(`Sin copia local: ${error.message}`);
  }
  const response = await fetch(url);
  if (!response.ok) throw new Error(`No se pudo descargar ${path}`);
  if (cache) await cache.put(url, response.clone()).catch((error) => console.info(`No se guardó ${path}: ${error.message}`));
  return response;
}

const unzip = (data) => new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream('gzip')));

const pending = {};
let streets = null; // plano de calles, una vez cargado

/* Carga cada archivo una sola vez. Si falla, el siguiente intento vuelve a pedirlo. */
function once(name, load) {
  if (!pending[name]) {
    pending[name] = load().catch((error) => {
      delete pending[name];
      throw error;
    });
  }
  return pending[name];
}

const readJson = async (name) => unzip(await (await savedFile(FILES[name])).arrayBuffer()).json();
const loadStreets = () => once('calles', async () => {
  streets = await buildGraph(await readJson('calles'));
  return streets;
});
const loadPlaces = () => once('lugares', async () => buildIndex(await readJson('lugares')));
const loadTiles = () => once('mapa', () => readJson('mapa'));

/* El mapa viene en partes, ordenadas desde Talca hacia afuera. Cada una se guarda apenas llega: si la descarga
   se corta, sigue donde quedó. Al leerlas no se cargan completas en memoria. */
const partPath = (i) => `./data/maule/mapa-${i}.bin`;
const parts = new Map();

async function savedPart(i) {
  if (!parts.has(i)) {
    const cache = await caches.open(DATA_CACHE);
    const hit = await cache.match(new URL(partPath(i), document.baseURI).href);
    if (!hit) return null;
    parts.set(i, await hit.blob());
  }
  return parts.get(i);
}

async function savePart(i) {
  if (await savedPart(i)) return;
  const url = new URL(partPath(i), document.baseURI).href;
  const response = await fetch(url);
  if (!response.ok) throw new Error('Se interrumpió la descarga del mapa.');
  const cache = await caches.open(DATA_CACHE);
  try {
    await cache.put(url, response);
  } catch (error) {
    throw new Error('No hay espacio para guardar el mapa en el iPhone.');
  }
  await savedPart(i);
}

/* Avance de la descarga, en bytes de mapa. */
export const zoneState = { ready: false, busy: false, saved: 0, total: 0, error: '' };

function report(changes) {
  Object.assign(zoneState, changes);
  bus.emit('zone', zoneState);
}

/* Guarda todo lo que falte. La copia anterior se borra solo cuando la nueva está completa. */
export async function loadZone() {
  if (zoneState.busy || zoneState.ready) return zoneState.ready;
  report({ busy: true, error: '' });
  try {
    await Promise.all([loadStreets(), loadPlaces(), loadTiles()]);
    const { parts: sizes } = await loadTiles();
    const total = sizes.reduce((sum, size) => sum + size, 0);
    let saved = 0;
    for (let i = 0; i < sizes.length; i += 1) {
      report({ saved, total });
      await savePart(i);
      saved += sizes[i];
    }
    report({ ready: true, saved, total });
    const names = await caches.keys();
    await Promise.all(names.filter((name) => name.startsWith('datos-cardash-') && name !== DATA_CACHE).map((name) => caches.delete(name)));
  } catch (error) {
    report({ error: /mapa/.test(error.message) ? error.message : 'Se interrumpió la descarga del mapa.' });
  }
  report({ busy: false });
  return zoneState.ready;
}

/* Una tesela del mapa guardado, o null si está fuera de la zona o aún no se descarga. */
export async function zoneTile(z, x, y) {
  const { tiles } = await loadTiles();
  const entry = tiles[`${z}/${x}/${y}`];
  const part = entry && await savedPart(entry[0]);
  return part ? unzip(part.slice(entry[1], entry[1] + entry[2])).arrayBuffer() : null;
}

/* ---------- Búsqueda ---------- */
const SHORT = new Map(Object.entries({ av: 'avenida', avda: 'avenida', pje: 'pasaje', psje: 'pasaje', psj: 'pasaje', sta: 'santa', sto: 'santo', gral: 'general', pdte: 'presidente', lib: 'libertador' }));
const SKIP = new Set(['de', 'del', 'la', 'las', 'los', 'el', 'en', 'calle', 'numero', 'n', 'nro', 'avenida', 'pasaje']);

const words = (text) => String(text).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
  .replace(/½|(?<=\d) ?(?:y medio|medio|med)\b/g, ' 1/2').replace(/[^a-z0-9/]+/g, ' ').trim().split(' ').filter(Boolean).map((w) => SHORT.get(w) || w);

/* Las cifras deben coincidir completas; las palabras, desde el comienzo. */
const hasWord = (list, wanted) => list.some((w) => (/^\d/.test(wanted) ? w === wanted : w.startsWith(wanted)));

function buildIndex({ streets, places, towns }) {
  return {
    streets: streets.map(([name, town, x, y, data]) => ({ name, town, x, y, data, words: words(name), town_: words(town) })),
    places: places.map(([name, address, x, y, kind]) => ({ name, address, lon: x / 1e5, lat: y / 1e5, kind, words: words(name), extra: words(address) })),
    towns: towns.map(([name, level, x, y]) => ({ name, level, lon: x / 1e5, lat: y / 1e5, words: words(name) }))
  };
}

function houses(street) {
  const list = [];
  let [n, x, y] = [0, street.x, street.y];
  for (let i = 0; i < street.data.length; i += 3) {
    n += street.data[i];
    x += street.data[i + 1];
    y += street.data[i + 2];
    list.push({ n, lon: x / 1e5, lat: y / 1e5 });
  }
  return list;
}

const TOWN_KIND = ['Ciudad', 'Ciudad', 'Pueblo', 'Sector', 'Localidad'];

const place = (name, address, point) => ({ id: `z${Math.round(point.lon * 1e5)}${Math.round(point.lat * 1e5)}`, name, address, lat: point.lat, lon: point.lon });

/* Número exacto o, si no figura, el más cercano de la misma vereda. */
function findHouse(street, number) {
  const list = houses(street);
  const exact = list.find((e) => e.n === number);
  if (exact) return { point: exact, exact: true };
  const near = list.filter((e) => e.n % 2 === number % 2 && Math.abs(e.n - number) <= 120).sort((a, b) => Math.abs(a.n - number) - Math.abs(b.n - number))[0];
  return near ? { point: near, exact: false } : null;
}

function matchStreets(index, tokens, near, number) {
  const wanted = tokens.filter((t) => !SKIP.has(t));
  if (!wanted.length) return [];
  const found = [];
  index.streets.forEach((street) => {
    if (!wanted.every((t) => hasWord(street.words, t) || hasWord(street.town_, t)) || !wanted.some((t) => hasWord(street.words, t))) return;
    let point = null;
    let label = street.name;
    let penalty = 0;
    if (number === null) {
      const list = houses(street);
      point = list[Math.floor(list.length / 2)];
    } else {
      const house = findHouse(street, number);
      if (!house) return;
      ({ point } = house);
      label = `${street.name} ${house.exact ? number : `${number} (aprox.)`}`;
      if (!house.exact) penalty = 1500;
    }
    const spare = street.words.filter((w) => !SKIP.has(w) && !wanted.some((t) => (/^\d/.test(t) ? w === t : w.startsWith(t)))).length;
    found.push({ ...place(label, street.town, point), score: spare * 4000 + penalty + Math.min(20000, distance(near, point)) });
  });
  return found;
}

function matchPlaces(index, tokens, near) {
  const wanted = tokens.filter((t) => !SKIP.has(t));
  if (!wanted.length) return [];
  const found = [];
  index.places.forEach((p) => {
    if (!wanted.every((t) => hasWord(p.words, t) || hasWord(p.extra, t)) || !wanted.some((t) => hasWord(p.words, t))) return;
    const starts = p.words.length && p.words[0].startsWith(wanted[0]) ? 0 : 3000;
    const partial = wanted.filter((t) => !p.words.includes(t)).length * 2500;
    found.push({ ...place(p.name, p.address, p), score: 1000 + starts + partial + Math.min(20000, distance(near, p)) });
  });
  return found;
}

/* «1 Sur con 6 Oriente»: el cruce de dos calles sale del plano de calles. */
async function matchCorner(text, near) {
  const parts = text.split(/\s+(?:con|esquina|esq\.?|y)\s+/i);
  if (parts.length !== 2) return [];
  const g = await loadStreets();
  const nodesOf = (part) => {
    const wanted = words(part).filter((t) => !SKIP.has(t));
    const names = new Set(g.names.map((name, i) => ({ i, list: words(name).filter((w) => !SKIP.has(w)) }))
      .filter(({ list }) => wanted.length && list.length === wanted.length && wanted.every((t) => hasWord(list, t))).map(({ i }) => i));
    const nodes = new Map();
    if (names.size) g.name.forEach((n, e) => { if (names.has(n)) { nodes.set(g.a[e], n); nodes.set(g.b[e], n); } });
    return nodes;
  };
  const [first, second] = parts.map(nodesOf);
  const found = [...first.keys()].filter((node) => second.has(node)).map((node) => {
    const point = { lon: g.lon[node], lat: g.lat[node] };
    return { ...place(`${g.names[first.get(node)]} con ${g.names[second.get(node)]}`, 'Cruce de calles', point), score: distance(near, point) - 100000 }; // siempre antes que un lugar de nombre parecido
  }).sort((a, b) => a.score - b.score);
  return found.filter((p, i) => !found.slice(0, i).some((q) => distance(q, p) < 150));
}

/* Ciudades, pueblos y sectores, del más importante al más pequeño. */
function matchTowns(index, tokens, near) {
  const wanted = tokens.filter((t) => !SKIP.has(t));
  if (!wanted.length) return [];
  return index.towns.filter((town) => wanted.every((t) => hasWord(town.words, t))).map((town) => {
    const spare = town.words.filter((w) => !SKIP.has(w)).length - wanted.length;
    return { ...place(town.name, TOWN_KIND[town.level] || 'Sector', town), score: (spare ? 2500 * spare : -60000) + town.level * 1500 + Math.min(20000, distance(near, town)) / 4 };
  });
}

export async function searchZone(text, near, limit = 8) {
  const from = inZone(near) ? near : { lat: -35.4264, lon: -71.6554 };
  const index = await loadPlaces();
  const tokens = words(text);
  if (!tokens.length) return [];
  /* El número de la casa es la última cifra que no abre la búsqueda: «6 Oriente 1234». */
  const spot = tokens.findLastIndex((t, i) => i > 0 && /^\d{1,5}$/.test(t));
  const number = spot > 0 ? Number(tokens[spot]) : null;
  let found = [
    ...await matchCorner(text, from),
    ...matchTowns(index, tokens, from),
    ...(number === null ? [] : matchStreets(index, tokens.filter((t, i) => i !== spot), from, number)),
    ...matchStreets(index, tokens, from, null),
    ...matchPlaces(index, tokens, from)
  ].sort((a, b) => a.score - b.score);
  found = found.filter((p, i) => !found.slice(0, i).some((q) => q.name === p.name && distance(q, p) < 60)).slice(0, limit);
  return found.map(({ score, ...rest }) => rest);
}

export async function poiZone(kind, near, limit = 15) {
  const index = await loadPlaces();
  return index.places.filter((p) => p.kind === kind && distance(near, p) < 15000)
    .sort((a, b) => distance(near, a) - distance(near, b)).slice(0, limit).map((p) => place(p.name, p.address, p));
}

/* ---------- Plano de calles ---------- */
const CLASS = ['motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'unclassified', 'residential', 'living_street', 'service', 'unknown', 'track'];
/* Velocidad media esperable en cada tipo de calle, en km/h, con cruces y semáforos incluidos. */
const CRUISE = [105, 82, 42, 38, 34, 42, 24, 14, 14, 18, 14];
const PRIVATE = 4;
const LINK = 8;
const RING = 16;
const CELL = 0.004;

function distance(a, b) {
  return METERS * Math.hypot((b.lon - a.lon) * Math.cos(((a.lat + b.lat) / 2) * RAD), b.lat - a.lat);
}

const bearing = (ax, ay, bx, by) => (Math.atan2((bx - ax) * Math.cos(ay * RAD), by - ay) / RAD + 360) % 360;
const turnBetween = (from, to) => ((to - from + 540) % 360) - 180;

/* Se arma por tandas para que la pantalla siga respondiendo. */
const breathe = () => new Promise((resolve) => setTimeout(resolve, 0));

async function buildGraph(raw) {
  const count = raw.a.length;
  const nodes = raw.nodes.length / 2;
  const g = {
    ...raw, count,
    lon: new Float64Array(nodes), lat: new Float64Array(nodes),
    from: new Int32Array(count + 1), length: new Float32Array(count),
    points: null, out: Array.from({ length: nodes }, () => []), enter: new Float32Array(count * 2), leave: new Float32Array(count * 2),
    banned: new Set(), cells: new Map()
  };
  let [x, y] = [0, 0];
  for (let i = 0; i < nodes; i += 1) {
    x += raw.nodes[i * 2];
    y += raw.nodes[i * 2 + 1];
    g.lon[i] = x / 1e5;
    g.lat[i] = y / 1e5;
  }
  for (let e = 0; e < count; e += 1) g.from[e + 1] = g.from[e] + raw.count[e] + 2;
  g.points = new Float64Array(g.from[count] * 2);
  let read = 0;
  for (let e = 0; e < count; e += 1) {
    if (e % 6000 === 5999) await breathe();
    let write = g.from[e] * 2;
    const push = (lon, lat) => { g.points[write] = lon; g.points[write + 1] = lat; write += 2; };
    const [a, b] = [raw.a[e], raw.b[e]];
    push(g.lon[a], g.lat[a]);
    [x, y] = [Math.round(g.lon[a] * 1e5), Math.round(g.lat[a] * 1e5)];
    for (let k = 0; k < raw.count[e]; k += 1) {
      x += raw.geo[read];
      y += raw.geo[read + 1];
      read += 2;
      push(x / 1e5, y / 1e5);
    }
    push(g.lon[b], g.lat[b]);
    measureEdge(g, e);
    if (raw.flags[e] & 1) g.out[a].push(e * 2);
    if (raw.flags[e] & 2) g.out[b].push(e * 2 + 1);
  }
  for (let i = 0; i < raw.bans.length; i += 2) g.banned.add(raw.bans[i] * count * 2 + raw.bans[i + 1]);
  delete g.geo;
  delete g.nodes;
  return g;
}

const pointAt = (g, e, k) => ({ lon: g.points[(g.from[e] + k) * 2], lat: g.points[(g.from[e] + k) * 2 + 1] });

function measureEdge(g, e) {
  const total = g.from[e + 1] - g.from[e];
  let length = 0;
  const cells = new Set();
  const list = [];
  for (let k = 0; k < total; k += 1) list.push(pointAt(g, e, k));
  for (let k = 1; k < total; k += 1) {
    const [p, q] = [list[k - 1], list[k]];
    const meters = distance(p, q);
    length += meters;
    const parts = Math.max(1, Math.ceil(meters / 200));
    for (let i = 0; i <= parts; i += 1) cells.add(cellKey(p.lon + (q.lon - p.lon) * (i / parts), p.lat + (q.lat - p.lat) * (i / parts)));
  }
  g.length[e] = length;
  cells.forEach((key) => {
    if (!g.cells.has(key)) g.cells.set(key, []);
    g.cells.get(key).push(e);
  });
  /* Rumbo a unos 15 m de cada extremo: ignora los quiebres diminutos del dibujo. */
  const ahead = (points) => {
    let walked = 0;
    for (let k = 1; k < points.length; k += 1) {
      walked += distance(points[k - 1], points[k]);
      if (walked >= 15 || k === points.length - 1) return bearing(points[0].lon, points[0].lat, points[k].lon, points[k].lat);
    }
    return 0;
  };
  const start = ahead(list);
  const end = ahead([...list].reverse());
  g.enter[e * 2] = start;
  g.leave[e * 2] = (end + 180) % 360;
  g.enter[e * 2 + 1] = end;
  g.leave[e * 2 + 1] = (start + 180) % 360;
}

const cellKey = (lon, lat) => Math.floor((lon + 180) / CELL) * 100000 + Math.floor((lat + 90) / CELL);

/* Punto de la calle más cercano. Con rumbo, prefiere las calles que van en esa dirección. */
function snap(g, p, { heading = null, reach = 1, arrival = false } = {}) {
  let best = null;
  const seen = new Set();
  const kx = METERS * Math.cos(p.lat * RAD);
  for (let i = -reach; i <= reach; i += 1) {
    for (let j = -reach; j <= reach; j += 1) {
      (g.cells.get(cellKey(p.lon + i * CELL, p.lat + j * CELL)) || []).forEach((e) => {
        if (seen.has(e)) return;
        seen.add(e);
        let walked = 0;
        for (let k = 1; k < g.from[e + 1] - g.from[e]; k += 1) {
          const [a, b] = [pointAt(g, e, k - 1), pointAt(g, e, k)];
          const [ax, ay] = [(a.lon - p.lon) * kx, (a.lat - p.lat) * METERS];
          const [dx, dy] = [(b.lon - a.lon) * kx, (b.lat - a.lat) * METERS];
          const size = Math.hypot(dx, dy);
          const t = size ? Math.min(1, Math.max(0, -(ax * dx + ay * dy) / (size * size))) : 0;
          const off = Math.hypot(ax + t * dx, ay + t * dy);
          let score = off;
          if (heading !== null) {
            const angle = Math.abs(turnBetween(bearing(a.lon, a.lat, b.lon, b.lat), heading));
            const aligned = Math.min(g.flags[e] & 1 ? angle : 180, g.flags[e] & 2 ? 180 - angle : 180);
            score += aligned > 45 ? 40 : aligned * 0.3;
          }
          if (arrival && (g.cls[e] === 0 || g.flags[e] & LINK)) score += 60;
          if (!best || score < best.score) {
            best = { edge: e, off, score, walked: walked + size * t, point: { lon: a.lon + (b.lon - a.lon) * t, lat: a.lat + (b.lat - a.lat) * t }, bearing: bearing(a.lon, a.lat, b.lon, b.lat) };
          }
          walked += size;
        }
      });
    }
  }
  return best || (reach < 5 ? snap(g, p, { heading, reach: reach + 4, arrival }) : null);
}

const roadName = (g, e) => g.names[g.name[e]] || (g.ref[e] ? `Ruta ${g.names[g.ref[e]]}` : '');

/* Lugar del auto sobre la calzada y rumbo de la calle. Sin rumbo conocido, se usa el sentido del tránsito.
   Devuelve null fuera de la zona, a más de reach metros de una calle o si el plano aún no se carga. */
export function onRoad(position, heading, reach) {
  if (!streets || !inZone(position)) return null;
  const hit = snap(streets, position, { heading });
  if (!hit || hit.off > reach) return null;
  const flags = streets.flags[hit.edge];
  const back = (hit.bearing + 180) % 360;
  const gap = (value) => Math.abs(turnBetween(value, heading === null ? 0 : heading));
  let along = hit.bearing;
  if ((flags & 3) === 2) along = back;
  else if ((flags & 3) === 3 && gap(back) < gap(along)) along = back;
  return { ...hit.point, bearing: along, aligned: heading !== null && gap(along) < 40 };
}

/* Nombres de calles que el mapa no trae y que se obtuvieron de las direcciones. */
export async function zoneLabels() {
  const { labels, names } = await loadStreets();
  return labels.map(([name, deltas]) => {
    let [x, y] = [0, 0];
    const line = [];
    for (let i = 0; i < deltas.length; i += 2) {
      x += deltas[i];
      y += deltas[i + 1];
      line.push([x / 1e5, y / 1e5]);
    }
    return { name: names[name], line };
  });
}

/* Calle por la que se circula y su límite de velocidad, si figura. */
export async function roadAt(position) {
  if (!inZone(position)) return null;
  const g = await loadStreets();
  const hit = snap(g, position, { heading: position.speed > 8 ? position.heading : null });
  return hit && hit.off < (position.speed > 7 ? 30 : 60) ? { name: roadName(g, hit.edge), limit: g.max[hit.edge] } : null;
}

/* ---------- Cálculo de rutas (A* sobre tramos, respeta sentidos y giros prohibidos) ---------- */
function speedOf(g, e) {
  const type = g.cls[e];
  let speed = CRUISE[type];
  if (g.flags[e] & LINK) speed = Math.min(speed, 45);
  const limit = g.max[e];
  if (limit) speed = type < 2 ? Math.min(limit * 0.86, 104) : Math.min(limit * 0.9, Math.max(speed, limit * 0.72));
  return speed / 3.6;
}

const edgeSeconds = (g, e) => (g.length[e] / speedOf(g, e)) * (g.flags[e] & PRIVATE ? 4 : 1);

class Heap {
  constructor() { this.keys = []; this.values = []; }
  get size() { return this.keys.length; }

  push(key, value) {
    const { keys, values } = this;
    let i = keys.length;
    while (i > 0) {
      const up = (i - 1) >> 1;
      if (keys[up] <= key) break;
      keys[i] = keys[up];
      values[i] = values[up];
      i = up;
    }
    keys[i] = key;
    values[i] = value;
  }

  pop() {
    const { keys, values } = this;
    const top = values[0];
    const key = keys.pop();
    const value = values.pop();
    const size = keys.length;
    let i = 0;
    while (size && i * 2 + 1 < size) {
      let down = i * 2 + 1;
      if (down + 1 < size && keys[down + 1] < keys[down]) down += 1;
      if (keys[down] >= key) break;
      keys[i] = keys[down];
      values[i] = values[down];
      i = down;
    }
    if (size) {
      keys[i] = key;
      values[i] = value;
    }
    return top;
  }
}

function findPath(g, from, to) {
  const start = snap(g, from, { heading: from.speed > 8 ? from.heading : null });
  const goal = snap(g, to, { arrival: true });
  if (!start || !goal || start.off > 1500 || goal.off > 1500) throw new Error('No hay calles registradas cerca de ese punto.');

  const cost = new Float64Array(g.count * 2).fill(Infinity); // segundos hasta terminar cada tramo dirigido
  const parent = new Int32Array(g.count * 2).fill(-1);
  const closed = new Uint8Array(g.count * 2);
  const heap = new Heap();
  const guess = (node) => distance({ lon: g.lon[node], lat: g.lat[node] }, goal.point) / 32;
  const headOf = (d) => (d & 1 ? g.a[d >> 1] : g.b[d >> 1]);
  let best = { cost: Infinity, edge: -1 };

  const finish = (d, before, entry) => {
    /* Llegar por este tramo cuesta solo la parte recorrida hasta el destino. */
    const e = d >> 1;
    const reach = d & 1 ? g.length[e] - goal.walked : goal.walked;
    if (reach < entry) return;
    const total = before + ((reach - entry) / g.length[e] || 0) * edgeSeconds(g, e);
    if (total < best.cost) best = { cost: total, edge: d };
  };

  [0, 1].forEach((side) => {
    const e = start.edge;
    if (!(g.flags[e] & (side ? 2 : 1))) return;
    const d = e * 2 + side;
    const entry = side ? g.length[e] - start.walked : start.walked;
    const facing = side ? (start.bearing + 180) % 360 : start.bearing;
    const against = from.speed > 8 && from.heading !== null && Math.abs(turnBetween(facing, from.heading)) > 100 ? 90 : 0;
    if (e === goal.edge) finish(d, against, entry);
    cost[d] = against + (1 - entry / g.length[e]) * edgeSeconds(g, e);
    heap.push(cost[d] + guess(headOf(d)), d);
  });

  while (heap.size) {
    const d = heap.pop();
    if (closed[d]) continue;
    closed[d] = 1;
    if (cost[d] >= best.cost) break;
    const node = headOf(d);
    const exits = g.out[node];
    for (let i = 0; i < exits.length; i += 1) {
      const next = exits[i];
      if (closed[next] || g.banned.has(d * g.count * 2 + next)) continue;
      const turn = turnBetween(g.leave[d], g.enter[next]);
      const back = next >> 1 === d >> 1;
      if (back && exits.length > 1) continue;
      const size = Math.abs(turn);
      const penalty = back || size > 165 ? 60 : size < 30 ? 0 : turn < 0 ? 7 : 3;
      const before = cost[d] + penalty;
      if (next >> 1 === goal.edge) {
        const known = best.cost;
        finish(next, before, 0);
        if (best.cost < known) best.parent = d;
      }
      const total = before + edgeSeconds(g, next >> 1);
      if (total >= cost[next]) continue;
      cost[next] = total;
      parent[next] = d;
      heap.push(total + guess(headOf(next)), next);
    }
  }
  if (best.edge < 0) throw new Error('No hay una ruta en auto hasta ese lugar.');
  const path = [best.edge];
  let step = best.parent === undefined ? -1 : best.parent;
  while (step >= 0) {
    path.push(step);
    step = parent[step];
  }
  return { path: path.reverse(), start, goal, seconds: best.cost };
}

/* ---------- Indicaciones ---------- */
const side = (angle) => (angle < 0 ? 'left' : 'right');

function modifierOf(angle) {
  const size = Math.abs(angle);
  if (size > 165) return 'uturn';
  if (size > 125) return `sharp ${side(angle)}`;
  if (size > 50) return side(angle);
  return size > 25 ? `slight ${side(angle)}` : 'straight';
}

/* Qué decir al pasar de un tramo al siguiente. Devuelve null si basta con seguir el camino. */
function junction(g, path, i) {
  const [d, next] = [path[i], path[i + 1]];
  const [e, f] = [d >> 1, next >> 1];
  const node = d & 1 ? g.a[e] : g.b[e];
  const angle = turnBetween(g.leave[d], g.enter[next]);
  const size = Math.abs(angle);
  const others = g.out[node].filter((o) => o !== next && o >> 1 !== e && !(g.flags[o >> 1] & PRIVATE) && g.cls[o >> 1] !== 8);
  const name = roadName(g, f);
  const [linkIn, linkOut] = [Boolean(g.flags[e] & LINK), Boolean(g.flags[f] & LINK)];
  const item = (type, modifier = modifierOf(angle)) => ({ type, modifier, name, angle });
  if (linkOut && !linkIn && size < 60) {
    /* El ramal toma el nombre de la vía a la que lleva. */
    const target = path.slice(i + 1).find((o) => !(g.flags[o >> 1] & LINK));
    const road = target === undefined ? '' : roadName(g, target >> 1);
    const enters = target !== undefined && g.cls[target >> 1] < Math.min(2, g.cls[e]) && road !== roadName(g, e);
    if (enters || g.cls[e] < 2) {
      const main = others[0];
      const direction = main === undefined ? angle : turnBetween(g.enter[main], g.enter[next]);
      return { ...item(enters ? 'on ramp' : 'off ramp', `slight ${side(direction)}`), name: road };
    }
  }
  if (linkIn && !linkOut && g.cls[f] < 2 && size < 60) return item('merge', size > 8 ? `slight ${side(angle)}` : 'straight');
  if (!others.length) return size > 165 ? item('turn') : null;
  if (size > 32) return item('turn');
  /* Bifurcación: otra salida casi en la misma dirección y de categoría parecida. */
  const rival = others.find((o) => Math.abs(turnBetween(g.leave[d], g.enter[o])) < 38 && Math.abs(turnBetween(g.enter[next], g.enter[o])) < 55 && g.cls[o >> 1] <= g.cls[f] + 1);
  if (rival !== undefined) {
    const same = name && name === roadName(g, e);
    const straighter = size < 15 && Math.abs(turnBetween(g.leave[d], g.enter[rival])) > size + 14;
    const branch = Boolean(g.flags[rival >> 1] & LINK) && !linkOut;
    if (!same && !branch && !straighter) return item('fork', `slight ${side(turnBetween(g.enter[rival], g.enter[next]))}`);
  }
  if (name && name !== roadName(g, e) && roadName(g, e) && g.cls[f] < 5) return item('new name', 'straight');
  return null;
}

function describe(g, { path, start, goal }) {
  const line = [];
  const limits = [];
  const steps = [];
  let walked = 0;
  let ring = null;
  const add = (p, limit) => {
    const last = line[line.length - 1];
    const meters = last ? distance(last, p) : 0;
    if (last && meters < 0.3) return;
    walked += meters;
    line.push(p);
    limits.push(limit);
  };
  steps.push({ type: 'depart', modifier: 'straight', name: roadName(g, path[0] >> 1), start: 0 });
  path.forEach((d, i) => {
    const e = d >> 1;
    const total = g.from[e + 1] - g.from[e];
    const points = [];
    for (let k = 0; k < total; k += 1) points.push(pointAt(g, e, k));
    if (d & 1) points.reverse();
    const cut = (hit) => (d & 1 ? g.length[e] - hit.walked : hit.walked);
    const begin = i === 0 ? cut(start) : 0;
    const end = i === path.length - 1 ? cut(goal) : Infinity;
    if (i === 0) add(start.point, g.max[e]);
    let along = 0;
    points.forEach((p, k) => {
      if (k) along += distance(points[k - 1], p);
      if (along >= begin && along <= end) add(p, g.max[e]);
    });
    if (i === path.length - 1) {
      add(goal.point, g.max[e]);
      return;
    }
    const next = path[i + 1];
    const inside = Boolean(g.flags[e] & RING);
    const entering = Boolean(g.flags[next >> 1] & RING);
    if (!inside && entering) {
      ring = { type: 'roundabout', modifier: 'right', exit: 0, name: '', start: walked };
      steps.push(ring);
    } else if (inside && ring) {
      const node = d & 1 ? g.a[e] : g.b[e];
      if (g.out[node].some((o) => !(g.flags[o >> 1] & RING) && o >> 1 !== e)) ring.exit += 1;
      if (!entering) {
        ring.name = roadName(g, next >> 1);
        ring = null;
      }
    } else if (!inside) {
      const found = junction(g, path, i);
      if (found) steps.push({ ...found, start: walked });
    }
  });
  steps.push({ type: 'arrive', modifier: '', name: '', start: walked });
  return { line, limits, steps: joinTurns(steps), distance: walked };
}

/* Cruzar una avenida con bandejón produce dos giros seguidos: se anuncian como uno. */
function joinTurns(steps) {
  const out = [];
  steps.forEach((step) => {
    const last = out[out.length - 1];
    if (last && last.type === 'turn' && step.type === 'turn' && step.start - last.start < 32 && Math.sign(last.angle) === Math.sign(step.angle)) {
      last.angle += step.angle;
      last.modifier = Math.abs(last.angle) > 145 ? 'uturn' : modifierOf(last.angle);
      last.name = step.name;
      return;
    }
    if (last && last.type !== 'depart' && step.type === 'new name' && step.start - last.start < 60) {
      last.name = step.name;
      return;
    }
    out.push(step);
  });
  return out;
}

/* Ruta dentro de la zona descargada, sin conexión. */
export async function routeZone(from, to) {
  const g = await loadStreets();
  const found = findPath(g, from, to);
  const route = describe(g, found);
  route.steps.forEach((step, i) => { step.distance = (route.steps[i + 1] || step).start - step.start; });
  return { ...route, duration: found.seconds };
}
