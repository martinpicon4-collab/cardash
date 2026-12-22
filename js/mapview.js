/* CarDash: mapa vectorial con vista 3D de conducción (MapLibre GL). */

import { bus, settings } from './config.js';
import { symbol } from './icons.js';
import { alongRoute, carPlace, gps, nav } from './map.js';
import { savedFile, zoneLabels, zoneTile } from './zona.js';

const LIBRARY = '../vendor/maplibre/maplibre-gl.mjs';
const ONLINE_TILES = 'https://tiles.openfreemap.org/planet';
const FONTS = ['Noto Sans Regular', 'Noto Sans Bold'];
const FONT_RANGES = ['0-255', '256-511', '8192-8447'];
const START = { lat: -35.4264, lon: -71.6554 };

/* ---------- Colores ---------- */
const PALETTE = {
  dia: {
    land: '#F1EFE9', green: '#CBE6B8', wood: '#B9DBA6', water: '#9CCBF0', urban: '#E9E6DF', building: '#D9D4CA', buildingTop: '#E4DFD5',
    street: '#FFFFFF', edge: '#CFCAC0', main: '#FFE59A', mainEdge: '#E3B94C', highway: '#FFBE55', highwayEdge: '#D98A1E', rail: '#BDB8AF',
    text: '#33363D', soft: '#6A6F79', halo: '#FFFFFF', sky: '#8CC4F2', horizon: '#E8F2FA', route: '#1F7BFF', routeEdge: '#0B4FC2'
  },
  noche: {
    land: '#1B212C', green: '#1F3A30', wood: '#1C352B', water: '#12324F', urban: '#202735', building: '#2C3546', buildingTop: '#364056',
    street: '#465067', edge: '#161B24', main: '#6A6A55', mainEdge: '#1A1D22', highway: '#A8772B', highwayEdge: '#3A2A10', rail: '#3A4354',
    text: '#EEF1F6', soft: '#AEB7C6', halo: '#141922', sky: '#0A1424', horizon: '#26344B', route: '#3D9BFF', routeEdge: '#BFE0FF'
  }
};

const palette = () => PALETTE[document.documentElement.dataset.theme] || PALETTE.dia;

/* ---------- Estilo ---------- */
const byZoom = (...stops) => ['interpolate', ['exponential', 1.6], ['zoom'], ...stops];
const kind = (...names) => ['match', ['get', 'class'], names, true, false];
/* Detalles que no sirven para orientarse al conducir. */
const HIDDEN = ['gate', 'lift_gate', 'bollard', 'swimming_pool', 'waste_basket', 'bicycle_parking', 'pitch', 'playground', 'art_gallery', 'recycling', 'toilets', 'shelter', 'atm', 'parking', 'bus', 'office'];
const NAME = ['coalesce', ['get', 'name'], ''];

const empty = () => ({ type: 'FeatureCollection', features: [] });
let labels = empty(); // nombres de calles que faltan en el mapa

function style() {
  const c = palette();
  const roads = [
    ['service', kind('service', 'track'), c.street, c.edge, [14, 1, 17, 7, 20, 34], 14],
    ['minor', kind('minor', 'unclassified'), c.street, c.edge, [12, 0.8, 15, 5, 17, 15, 20, 76], 12.5],
    ['tertiary', kind('tertiary'), c.street, c.edge, [10, 0.8, 15, 7, 17, 19, 20, 92], 11],
    ['secondary', kind('secondary', 'primary'), c.main, c.mainEdge, [8, 0.8, 13, 4, 15, 9, 17, 23, 20, 108], 8],
    ['trunk', kind('trunk'), c.highway, c.highwayEdge, [6, 0.8, 12, 3.6, 15, 10, 17, 25, 20, 116], 6],
    ['motorway', kind('motorway'), c.highway, c.highwayEdge, [5, 0.9, 12, 4, 15, 12, 17, 29, 20, 130], 5]
  ];
  const line = (id, filter, color, stops, extra, minzoom) => ({
    id, type: 'line', source: 'mapa', 'source-layer': 'transportation', filter, minzoom,
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: { 'line-color': color, 'line-width': byZoom(...stops.map((v, i) => (i % 2 ? v + extra : v))) }
  });
  const streetNames = (id, source, minzoom = 13) => ({
    id, type: 'symbol', ...source, minzoom,
    layout: {
      'symbol-placement': 'line', 'text-field': NAME, 'text-font': ['Noto Sans Bold'], 'text-size': byZoom(13, 12, 17, 17), 'symbol-spacing': 230, 'text-padding': 6,
      'symbol-sort-key': ['match', ['get', 'class'], ['motorway', 'trunk'], 0, ['primary', 'secondary'], 1, 'tertiary', 2, 3]
    },
    paint: { 'text-color': c.text, 'text-halo-color': c.halo, 'text-halo-width': 2 }
  });
  const places = (id, filter, minzoom) => ({
    id, type: 'symbol', source: 'mapa', 'source-layer': 'poi', minzoom, filter: ['all', ['has', 'name'], filter],
    layout: { 'text-field': NAME, 'text-font': ['Noto Sans Regular'], 'text-size': 13, 'text-max-width': 8, 'text-padding': 14, 'symbol-sort-key': ['get', 'rank'] },
    paint: { 'text-color': c.soft, 'text-halo-color': c.halo, 'text-halo-width': 1.6 }
  });
  return {
    version: 8,
    glyphs: 'zona://letras/{fontstack}/{range}',
    sources: {
      mapa: { type: 'vector', tiles: ['zona://mapa/{z}/{x}/{y}'], minzoom: 0, maxzoom: 14, attribution: '© OpenMapTiles © OpenStreetMap' },
      ruta: { type: 'geojson', data: empty(), tolerance: 0.2 },
      giro: { type: 'geojson', data: empty() },
      nombres: { type: 'geojson', data: labels }
    },
    sky: { 'sky-color': c.sky, 'horizon-color': c.horizon, 'fog-color': c.horizon, 'fog-ground-blend': 0.72, 'horizon-fog-blend': 0.6, 'sky-horizon-blend': 0.8 },
    light: { anchor: 'viewport', color: '#FFFFFF', intensity: 0.22 },
    layers: [
      { id: 'fondo', type: 'background', paint: { 'background-color': c.land } },
      { id: 'urbano', type: 'fill', source: 'mapa', 'source-layer': 'landuse', filter: kind('residential', 'commercial', 'industrial', 'retail'), paint: { 'fill-color': c.urban } },
      { id: 'verde', type: 'fill', source: 'mapa', 'source-layer': 'landcover', filter: kind('grass'), paint: { 'fill-color': c.green, 'fill-opacity': 0.75 } },
      { id: 'bosque', type: 'fill', source: 'mapa', 'source-layer': 'landcover', filter: kind('wood'), paint: { 'fill-color': c.wood, 'fill-opacity': 0.75 } },
      { id: 'agua', type: 'fill', source: 'mapa', 'source-layer': 'water', paint: { 'fill-color': c.water } },
      { id: 'canales', type: 'line', source: 'mapa', 'source-layer': 'waterway', paint: { 'line-color': c.water, 'line-width': byZoom(10, 0.6, 14, 2.2, 18, 9) } },
      line('senderos', kind('path'), c.edge, [15, 1, 18, 4], 0, 16),
      line('tren', kind('rail'), c.rail, [11, 1, 16, 3], 0, 11),
      ...roads.map(([id, filter, , edge, stops, min]) => line(`${id}-borde`, filter, edge, stops, 2.4, min)),
      ...roads.map(([id, filter, color, , stops, min]) => line(id, filter, color, stops, 0, min)),
      { id: 'ruta-borde', type: 'line', source: 'ruta', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': c.routeEdge, 'line-width': byZoom(8, 6, 14, 11, 17, 24, 20, 90) } },
      { id: 'ruta', type: 'line', source: 'ruta', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': c.route, 'line-width': byZoom(8, 4, 14, 8, 17, 18, 20, 76) } },
      { id: 'giro', type: 'line', source: 'giro', filter: ['==', '$type', 'LineString'], minzoom: 14, layout: { 'line-cap': 'butt', 'line-join': 'round' }, paint: { 'line-color': '#FFFFFF', 'line-width': byZoom(14, 3, 17, 8, 20, 32) } },
      { id: 'giro-punta', type: 'fill', source: 'giro', filter: ['==', '$type', 'Polygon'], minzoom: 14, paint: { 'fill-color': '#FFFFFF' } },
      {
        id: 'edificios', type: 'fill-extrusion', source: 'mapa', 'source-layer': 'building', minzoom: 14.5,
        paint: {
          'fill-extrusion-color': ['interpolate', ['linear'], ['coalesce', ['get', 'render_height'], 4], 0, c.building, 30, c.buildingTop],
          'fill-extrusion-height': ['coalesce', ['get', 'render_height'], 4], 'fill-extrusion-base': ['coalesce', ['get', 'render_min_height'], 0], 'fill-extrusion-opacity': 0.72
        }
      },
      { /* Contornos detectados en imágenes satelitales: no traen altura, así que se dibujan bajos. */
        id: 'casas', type: 'fill-extrusion', source: 'mapa', 'source-layer': 'casas', minzoom: 15,
        paint: { 'fill-extrusion-color': c.building, 'fill-extrusion-height': 3, 'fill-extrusion-opacity': 0.6 }
      },
      {
        id: 'sentidos', type: 'symbol', source: 'mapa', 'source-layer': 'transportation', minzoom: 15,
        filter: ['all', ['match', ['get', 'oneway'], [1, -1], true, false], ['!', kind('path', 'rail', 'service')]],
        layout: {
          'symbol-placement': 'line', 'symbol-spacing': 130, 'icon-image': 'sentido', 'icon-size': byZoom(15, 0.42, 17, 0.8, 19, 1.4), 'icon-rotation-alignment': 'map', 'icon-pitch-alignment': 'map',
          'icon-rotate': ['case', ['==', ['get', 'oneway'], -1], 180, 0], 'icon-keep-upright': false, 'icon-ignore-placement': true, 'icon-padding': 0
        }
      },
      streetNames('nombres-calles', { source: 'mapa', 'source-layer': 'transportation_name', filter: ['!', kind('path')] }),
      streetNames('nombres-agregados', { source: 'nombres' }, 14.5),
      { /* Número de la ruta: 5, 115-CH, K-60… */
        id: 'rutas', type: 'symbol', source: 'mapa', 'source-layer': 'transportation_name', minzoom: 7,
        filter: ['all', ['has', 'ref'], kind('motorway', 'trunk', 'primary', 'secondary', 'tertiary'), ['<=', ['length', ['get', 'ref']], 8]],
        layout: {
          'symbol-placement': 'line', 'symbol-spacing': 420, 'text-field': ['get', 'ref'], 'text-font': ['Noto Sans Bold'], 'text-size': 12, 'text-rotation-alignment': 'viewport', 'text-pitch-alignment': 'viewport',
          'icon-image': 'ruta-numero', 'icon-text-fit': 'both', 'icon-text-fit-padding': [3, 6, 3, 6], 'icon-rotation-alignment': 'viewport', 'icon-pitch-alignment': 'viewport',
          'symbol-sort-key': ['match', ['get', 'class'], 'motorway', 0, 'trunk', 1, 'primary', 2, 3]
        },
        paint: { 'text-color': '#FFFFFF' }
      },
      places('servicios', kind('fuel', 'hospital', 'pharmacy', 'police', 'fire_station', 'college', 'school', 'stadium', 'railway'), 15),
      places('lugares', ['all', ['!', kind('fuel', 'hospital', 'pharmacy', 'police', 'fire_station', 'college', 'school', 'stadium', 'railway', ...HIDDEN)], ['<=', ['get', 'rank'], 20]], 16.2),
      {
        id: 'barrios', type: 'symbol', source: 'mapa', 'source-layer': 'place', minzoom: 12, maxzoom: 15, filter: kind('suburb', 'village', 'hamlet'),
        layout: { 'text-field': NAME, 'text-font': ['Noto Sans Regular'], 'text-size': 14, 'text-max-width': 8 },
        paint: { 'text-color': c.soft, 'text-halo-color': c.halo, 'text-halo-width': 1.8 }
      },
      {
        id: 'ciudades', type: 'symbol', source: 'mapa', 'source-layer': 'place', maxzoom: 14, filter: kind('city', 'town'),
        layout: { 'text-field': NAME, 'text-font': ['Noto Sans Bold'], 'text-size': byZoom(5, 13, 12, 22), 'text-max-width': 8 },
        paint: { 'text-color': c.text, 'text-halo-color': c.halo, 'text-halo-width': 2.2 }
      }
    ]
  };
}

const shape = (type, coordinates) => ({ type: 'Feature', properties: {}, geometry: { type, coordinates } });
const pair = (p) => [p.lon, p.lat];

/* ---------- Teselas y letras: primero las guardadas ---------- */
let onlineTemplate = null;

async function onlineTile(z, x, y, signal) {
  if (!onlineTemplate) {
    onlineTemplate = fetch(ONLINE_TILES).then((r) => {
      if (!r.ok) throw new Error('OpenFreeMap no responde.');
      return r.json();
    }).then((info) => info.tiles[0]).catch((error) => {
      onlineTemplate = null;
      throw error;
    });
  }
  const template = await onlineTemplate;
  const response = await fetch(template.replace('{z}', z).replace('{x}', x).replace('{y}', y), { signal });
  if (response.status === 204 || response.status === 404) return new ArrayBuffer(0);
  if (!response.ok) throw new Error('Falta una parte del mapa.');
  return response.arrayBuffer();
}

function setFailed(value) {
  if (mapView.tilesFailed === value) return;
  mapView.tilesFailed = value;
  bus.emit('map-tiles');
}

async function readResource({ url }, { signal }) {
  const [type, ...rest] = url.replace('zona://', '').split('/').map(decodeURIComponent);
  if (type === 'letras') {
    const [font, range] = rest;
    if (!FONTS.includes(font) || !FONT_RANGES.includes(range)) return { data: new ArrayBuffer(0) };
    return { data: await (await savedFile(`./data/letras/${font}-${range}.pbf`)).arrayBuffer() };
  }
  const [z, x, y] = rest.map(Number);
  const saved = await zoneTile(z, x, y).catch(() => null);
  if (saved) return { data: saved };
  try {
    const data = await onlineTile(z, x, y, signal);
    setFailed(false);
    return { data };
  } catch (error) {
    if (error.name !== 'AbortError') setFailed(true);
    throw error;
  }
}

/* Las letras se guardan de una vez para que los nombres también se lean sin conexión. */
export const saveFonts = () => Promise.allSettled(FONTS.flatMap((font) => FONT_RANGES.map((range) => savedFile(`./data/letras/${font}-${range}.pbf`))));

/* ---------- Mapa ---------- */
const root = document.createElement('div');
root.className = 'map-host';
const canvas = document.createElement('div');
canvas.className = 'map-canvas';
root.append(canvas);

let gl = null; // biblioteca MapLibre
let map = null;
let car = null;
let pins = [];
let goalPin = null;
let creating = null;

export const mapView = {
  follow: true,
  tilesFailed: false,
  failed: false,
  offset: 0,
  bottom: 0,

  get ready() { return Boolean(map); },

  /* El mapa es uno solo: se traslada entre el Dashboard y el módulo Mapas.
     offset es el ancho que tapa el panel izquierdo; bottom, el alto que tapan los botones. */
  mount(host, { offset = 0, bottom = 0 } = {}) {
    if (root.parentElement !== host) host.prepend(root);
    Object.assign(mapView, { offset, bottom });
    if (map) {
      map.resize();
      jump = true;
      wake();
    } else {
      createMap();
    }
  },

  recenter() {
    mapView.follow = true;
    zoomShift = 0;
    wake();
    bus.emit('map-follow');
  },

  zoom(step) {
    if (!map) return;
    if (mapView.follow) {
      zoomShift = Math.min(3, Math.max(-6, zoomShift + step));
      wake();
    } else {
      map.easeTo({ zoom: map.getZoom() + step, duration: 250 });
    }
  },

  showPlaces(places, onPick) {
    if (!map) return;
    pins.forEach((pin) => pin.remove());
    pins = places.map((place) => {
      const element = pinElement(place.name);
      element.addEventListener('click', () => onPick(place));
      return new gl.Marker({ element, anchor: 'bottom' }).setLngLat(pair(place)).addTo(map);
    });
    if (places.length) fit(places.length > 1 && gps.position ? [...places, gps.position] : places);
  },

  fitRoute() {
    if (map && nav.route) fit(nav.route.line);
  }
};

function pinElement(name) {
  const element = document.createElement('div');
  element.className = 'pin-poi';
  element.setAttribute('role', 'button');
  element.setAttribute('aria-label', name);
  element.append(symbol('pin'));
  return element;
}

/* Vista desde arriba que muestra todos los puntos. */
function fit(points) {
  mapView.follow = false;
  bus.emit('map-follow');
  const bounds = new gl.LngLatBounds();
  points.forEach((p) => bounds.extend(pair(p)));
  const { clientWidth: w, clientHeight: ht } = canvas;
  const left = Math.min(mapView.offset, w - 190);
  map.setPadding({ left: 0, right: 0, top: 0, bottom: 0 }); // el margen de la cámara de conducción se sumaría a este
  map.fitBounds(bounds, { bearing: 0, pitch: 0, maxZoom: 16, duration: 0, padding: { left: left + 34, right: 84, top: Math.min(50, ht / 6), bottom: Math.min(50, ht / 6) + mapView.bottom } });
}

function createMap() {
  if (creating) return creating;
  creating = (async () => {
    try {
      gl = await import(LIBRARY);
      gl.addProtocol('zona', readResource);
      const here = gps.last || START;
      const created = new gl.Map({
        container: canvas, style: style(), center: pair(here), zoom: 15.5, pitch: settings().view3d ? 45 : 0, minZoom: 4, maxZoom: 19, maxPitch: 65,
        attributionControl: false, fadeDuration: 120, dragRotate: false, pitchWithRotate: false, localIdeographFontFamily: false, canvasContextAttributes: { antialias: true }
      });
      created.addControl(new gl.AttributionControl({ compact: false }), 'bottom-right');
      created.on('dragstart', () => {
        mapView.follow = false;
        bus.emit('map-follow');
      });
      created.on('style.load', () => {
        addImages(created);
        drawRoute();
      });
      zoneLabels().then((list) => {
        labels = { type: 'FeatureCollection', features: list.map(({ name, line }) => ({ ...shape('LineString', line), properties: { name } })) };
        created.getSource('nombres')?.setData(labels);
        onFix(); // el plano de calles ya permite ajustar el auto a la calzada
      }).catch((error) => console.info(`Faltan nombres de calles: ${error.message}`));
      created.on('error', ({ error }) => console.info(`Mapa: ${error && error.message}`));
      map = created;
      new ResizeObserver(() => { if (root.isConnected && canvas.clientWidth) { map.resize(); jump = true; wake(); } }).observe(canvas);
      createCar();
      drawRoute();
      onFix();
      mapView.failed = false;
    } catch (error) {
      console.warn(`No se pudo crear el mapa: ${error.message}`);
      mapView.failed = true;
      creating = null;
    }
    bus.emit('map-tiles');
  })();
  return creating;
}

/* Flecha de sentido único y placa de las rutas. Se dibujan aquí para no depender de otra imagen. */
function addImages(target) {
  if (target.hasImage('sentido')) return;
  const size = 44;
  const brush = Object.assign(document.createElement('canvas'), { width: size, height: size }).getContext('2d');
  brush.fillStyle = document.documentElement.dataset.theme === 'noche' ? '#C9D2E2' : '#6F7785';
  brush.beginPath();
  [[2, 17], [24, 17], [24, 8], [42, 22], [24, 36], [24, 27], [2, 27]].forEach(([x, y]) => brush.lineTo(x, y));
  brush.fill();
  target.addImage('sentido', brush.getImageData(0, 0, size, size), { pixelRatio: 2 });
  brush.clearRect(0, 0, size, size);
  brush.fillStyle = '#FFFFFF';
  brush.beginPath();
  brush.roundRect(0, 0, size, size, 12);
  brush.fill();
  brush.fillStyle = '#1B5FAF';
  brush.beginPath();
  brush.roundRect(3, 3, size - 6, size - 6, 9);
  brush.fill();
  target.addImage('ruta-numero', brush.getImageData(0, 0, size, size), { pixelRatio: 2, stretchX: [[14, 30]], stretchY: [[14, 30]], content: [6, 6, 38, 38] });
}

function createCar() {
  const element = document.createElement('div');
  element.className = 'car';
  element.innerHTML = '<svg viewBox="0 0 64 64" aria-hidden="true"><circle cx="32" cy="32" r="30" fill="rgba(31,123,255,.18)"/><path d="M32 8L52 52L32 42L12 52Z" fill="#fff" stroke="#fff" stroke-width="7" stroke-linejoin="round"/><path d="M32 8L52 52L32 42Z" fill="#1263DE"/><path d="M32 8L12 52L32 42Z" fill="#3A93FF"/></svg>';
  car = new gl.Marker({ element, rotationAlignment: 'map', pitchAlignment: 'map', anchor: 'center' });
}

/* ---------- Ruta ---------- */
function drawRoute() {
  if (!map || !map.getSource('ruta')) return;
  const { route, destination, progress } = nav;
  if (goalPin) {
    goalPin.remove();
    goalPin = null;
  }
  if (destination) {
    const element = pinElement(destination.name);
    element.style.pointerEvents = 'none';
    goalPin = new gl.Marker({ element, anchor: 'bottom' }).setLngLat(pair(destination)).addTo(map);
  }
  map.getSource('ruta').setData(route ? remaining(progress ? progress.done : 0) : empty());
  drawnStep = null;
  drawTurn();
}

/* Solo se dibuja lo que falta por recorrer. */
function remaining(done) {
  const { line } = nav.route;
  const here = alongRoute(done);
  const rest = [pair(here), ...line.slice(here.index + 1).map(pair)];
  if (rest.length < 2) rest.push(rest[0]);
  return shape('LineString', rest);
}

let drawnStep = null;

/* Flecha blanca sobre la próxima maniobra. */
function drawTurn() {
  if (!map || !map.getSource('giro')) return;
  const step = nav.state === 'active' && nav.progress ? nav.progress.step : null;
  if (step === drawnStep) return;
  drawnStep = step;
  if (!step || ['arrive', 'new name', 'depart'].includes(step.type)) {
    map.getSource('giro').setData(empty());
    return;
  }
  const length = /roundabout|rotary/.test(step.type) ? 14 : 26;
  const points = [];
  for (let d = -length; d <= length; d += 2) points.push(alongRoute(step.start + d));
  const tip = alongRoute(step.start + length + 9);
  const base = points[points.length - 1];
  const kx = Math.cos(base.lat * Math.PI / 180);
  const [dx, dy] = [(tip.lon - base.lon) * kx, tip.lat - base.lat];
  const wing = (sign) => [base.lon + (sign * dy * 0.75) / kx, base.lat - sign * dx * 0.75];
  map.getSource('giro').setData({
    type: 'FeatureCollection',
    features: [shape('LineString', points.map(pair)), shape('Polygon', [[pair(tip), wing(1), wing(-1), pair(tip)]])]
  });
}

/* ---------- Cámara de conducción ---------- */
/* El GPS informa una vez por segundo. Entre lecturas se estima el avance para que el movimiento sea continuo. */
const shown = { lat: 0, lon: 0, bearing: 0, zoom: 16, pitch: 45, along: 0, set: false };
let fix = null;
let zoomShift = 0;
let jump = true;
let frame = 0;
let before = 0;
let touches = 0;
['touchstart', 'touchend', 'touchcancel'].forEach((name) => canvas.addEventListener(name, (event) => { touches = event.touches.length; }, { passive: true }));

const angleTo = (from, to) => ((to - from + 540) % 360) - 180;
const ON_ROUTE_M = 35;

function onFix() {
  const here = gps.last;
  if (!map || !here) return;
  const live = gps.position;
  const onRoute = nav.state === 'active' && nav.progress && nav.progress.off < ON_ROUTE_M;
  const spot = carPlace(live || here);
  fix = {
    lat: spot.lat, lon: spot.lon, at: performance.now(), speed: live && gps.state === 'fix' ? (live.speed || 0) / 3.6 : 0,
    heading: spot.heading, along: onRoute ? nav.progress.done : null
  };
  if (onRoute) map.getSource('ruta')?.setData(remaining(nav.progress.done));
  car.getElement().classList.toggle('stale', gps.state !== 'fix');
  if (!shown.set) {
    Object.assign(shown, { lat: spot.lat, lon: spot.lon, bearing: fix.heading || 0, along: fix.along || 0, set: true });
    car.setLngLat(pair(here)).addTo(map);
  }
  drawTurn();
  wake();
}

function goalView() {
  const age = Math.min(1.6, (performance.now() - fix.at) / 1000);
  const ahead = fix.speed * age;
  let target = fix;
  let bearing = fix.heading;
  if (fix.along !== null && nav.route) {
    target = alongRoute(fix.along + ahead);
    const next = alongRoute(fix.along + ahead + 18);
    const kx = Math.cos(target.lat * Math.PI / 180);
    if (next.lat !== target.lat || next.lon !== target.lon) bearing = Math.atan2((next.lon - target.lon) * kx, next.lat - target.lat) * 180 / Math.PI;
  } else if (fix.heading !== null && ahead) {
    const rad = fix.heading * Math.PI / 180;
    target = { lat: fix.lat + (ahead * Math.cos(rad)) / 111195, lon: fix.lon + (ahead * Math.sin(rad)) / (111195 * Math.cos(fix.lat * Math.PI / 180)) };
  }
  const kmh = fix.speed * 3.6;
  const driving = nav.state === 'active' || kmh > 8;
  let zoom = kmh > 90 ? 15.7 : kmh > 60 ? 16.2 : 17;
  if (nav.state === 'active' && nav.progress && nav.progress.toManeuver < 160) zoom = Math.max(zoom, 17);
  if (canvas.clientHeight < 300) zoom -= 0.3;
  return { lat: target.lat, lon: target.lon, bearing, zoom: zoom + zoomShift, pitch: settings().view3d ? (driving ? 60 : 50) : 0 };
}

function step(now) {
  frame = 0;
  if (!map || !fix || !root.isConnected || !canvas.clientWidth || document.visibilityState !== 'visible') return;
  const seconds = Math.min(0.2, (now - before) / 1000) || 0.016;
  before = now;
  const goal = goalView();
  const ease = (time) => (jump ? 1 : 1 - Math.exp(-seconds / time));
  const far = Math.hypot(goal.lat - shown.lat, goal.lon - shown.lon) > 0.004;
  const move = far ? 1 : ease(0.28);
  shown.lat += (goal.lat - shown.lat) * move;
  shown.lon += (goal.lon - shown.lon) * move;
  if (goal.bearing !== null) shown.bearing += angleTo(shown.bearing, goal.bearing) * (far ? 1 : ease(0.45));
  shown.zoom += (goal.zoom - shown.zoom) * ease(0.6);
  shown.pitch += (goal.pitch - shown.pitch) * ease(0.6);
  jump = false;
  car.setLngLat([shown.lon, shown.lat]).setRotation(shown.bearing);
  if (mapView.follow && touches === 0) {
    const { clientHeight: ht, clientWidth: w } = canvas;
    map.jumpTo({
      center: [shown.lon, shown.lat], bearing: shown.bearing, zoom: shown.zoom, pitch: shown.pitch,
      /* El auto queda en el tercio inferior de lo que está a la vista. */
      padding: { left: Math.min(mapView.offset, w * 0.6), right: 0, top: Math.max(0, ht - mapView.bottom) * (settings().view3d ? 0.42 : 0.2), bottom: mapView.bottom }
    });
  }
  const still = Math.abs(goal.lat - shown.lat) + Math.abs(goal.lon - shown.lon) < 2e-7 && Math.abs(goal.zoom - shown.zoom) < 0.004
    && Math.abs(goal.pitch - shown.pitch) < 0.05 && (goal.bearing === null || Math.abs(angleTo(shown.bearing, goal.bearing)) < 0.1);
  if (!still || (fix.speed > 1 && now - fix.at < 1600)) wake();
}

function wake() {
  if (!frame) frame = requestAnimationFrame(step);
}

/* ---------- Avisos ---------- */
bus.on('gps', onFix);
bus.on('gps-state', onFix);
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible') return;
  jump = true;
  wake();
});

let drawnRoute = null;
let drawnDestination = null;
bus.on('nav', () => {
  if (nav.destination === drawnDestination && nav.route === drawnRoute) return;
  drawnDestination = nav.destination;
  drawnRoute = nav.route;
  drawRoute();
  onFix();
});

let drawnTheme = document.documentElement.dataset.theme;
new MutationObserver(() => {
  const { theme } = document.documentElement.dataset;
  if (theme === drawnTheme) return;
  drawnTheme = theme;
  if (map) map.setStyle(style(), { diff: false });
}).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
bus.on('data:settings', wake);
