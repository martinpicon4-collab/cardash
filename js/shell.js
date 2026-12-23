/* CarDash: marco visual. Reloj, dock, cuadrícula, tema, navegación entre vistas, ventanas y avisos. */

import { APPS, bus, settings } from './config.js';
import { appTile, symbol } from './icons.js';

export const $ = (id) => document.getElementById(id);

/* Crea un elemento. Todo texto entra como nodo de texto, nunca como HTML. */
export function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  Object.entries(props).forEach(([key, value]) => {
    if (value === undefined || value === null || value === false) return;
    if (key === 'class') el.className = value;
    else if (key.startsWith('on')) el.addEventListener(key.slice(2), value);
    else if (key in el && !key.startsWith('aria')) el[key] = value;
    else el.setAttribute(key, value === true ? '' : value);
  });
  if (tag === 'button' && !props.type) el.type = 'button';
  el.append(...children.flat().filter((child) => child !== null && child !== undefined && child !== false));
  return el;
}

/* Reemplaza el contenido de un elemento; ignora los huecos (null o false). */
export function fill(el, ...children) {
  el.replaceChildren(...children.flat().filter((child) => child !== null && child !== undefined && child !== false));
}

/* Botón con ícono y texto; si solo lleva ícono, label es su nombre accesible. */
export function button({ label, icon, iconOptions, kind = '', iconOnly = false, onclick, disabled }) {
  return h('button', { class: `btn ${kind} ${iconOnly ? 'icon' : ''}`, onclick, disabled, 'aria-label': iconOnly ? label : null },
    icon ? symbol(icon, iconOptions) : null, iconOnly ? null : label);
}

/* ---------- Avisos ---------- */
let toastTimer = 0;
export function toast(message) {
  $('toast').textContent = message;
  $('toast').classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => $('toast').classList.remove('show'), 3400);
}

/* ---------- Ventanas ---------- */
/* fields: [{name, label, type, value, placeholder, options, required, inputMode}].
   Devuelve los valores, o null si se cancela. validate puede devolver un mensaje de error. */
export function modal({ title, text, fields = [], confirm = 'Guardar', cancel = 'Cancelar', danger = false, validate }) {
  return new Promise((resolve) => {
    const previous = document.activeElement;
    const error = h('p', { class: 'error', role: 'alert' });
    const inputs = {};

    const rows = fields.map((field) => {
      let input;
      if (field.options) {
        input = h('select', { name: field.name }, field.options.map(([value, label]) => h('option', { value }, label)));
      } else if (field.type === 'textarea') {
        input = h('textarea', { name: field.name, rows: 3, placeholder: field.placeholder || '' });
      } else {
        input = h('input', { name: field.name, type: field.type || 'text', placeholder: field.placeholder || '', autocomplete: 'off', step: field.step });
        if (field.inputMode) input.inputMode = field.inputMode;
      }
      if (field.value !== undefined) input.value = field.value;
      inputs[field.name] = input;
      return h('label', { class: 'field' }, h('span', {}, field.label), input);
    });

    const close = (value) => {
      document.removeEventListener('keydown', onKey);
      $('modal-root').replaceChildren();
      if (previous && previous.isConnected) previous.focus({ preventScroll: true });
      resolve(value);
    };
    const onKey = (event) => { if (event.key === 'Escape' && cancel) close(null); };

    const form = h('form', {
      class: 'modal', role: 'dialog', 'aria-modal': 'true', 'aria-label': title, noValidate: true,
      onsubmit: (event) => {
        event.preventDefault();
        const values = Object.fromEntries(Object.entries(inputs).map(([name, input]) => [name, input.value.trim()]));
        const missing = fields.find((field) => field.required && !values[field.name]);
        const problem = missing ? `Falta completar: ${missing.label}.` : validate && validate(values);
        if (problem) {
          error.textContent = problem;
          return;
        }
        close(values);
      }
    },
    h('h2', {}, title),
    h('div', { class: 'content' }, text ? h('p', {}, text) : null, rows, error),
    h('div', { class: 'buttons' },
      cancel ? h('button', { class: 'btn', onclick: () => close(null) }, cancel) : null,
      h('button', { class: `btn ${danger ? 'danger' : 'primary'}`, type: 'submit' }, confirm)));

    $('modal-root').replaceChildren(form);
    document.addEventListener('keydown', onKey);
    form.querySelector('[type="submit"]').focus({ preventScroll: true });
  });
}

/* ---------- Reloj ---------- */
export function formatTime(date) {
  const { hour12 } = settings();
  const minutes = String(date.getMinutes()).padStart(2, '0');
  const hours = date.getHours();
  return hour12 ? `${hours % 12 || 12}:${minutes} ${hours < 12 ? 'AM' : 'PM'}` : `${String(hours).padStart(2, '0')}:${minutes}`;
}

function tick() {
  const now = new Date();
  const label = formatTime(now);
  if ($('clock').textContent !== label) {
    $('clock').textContent = label;
    $('clock').classList.toggle('long', label.length > 5);
    applyTheme();
    bus.emit('minute', now);
  }
}

/* ---------- Tema, dock y atenuador ---------- */
export function isNight() {
  const { theme } = settings();
  if (theme !== 'auto') return theme === 'noche';
  const now = new Date();
  const minutes = now.getHours() * 60 + now.getMinutes();
  return minutes < 7 * 60 || minutes >= 19 * 60 + 30;
}

export function applyTheme() {
  const night = isNight();
  const { dockSide, dimmer } = settings();
  document.documentElement.dataset.theme = night ? 'noche' : 'dia';
  document.documentElement.dataset.dock = dockSide;
  $('dimmer').style.opacity = night ? dimmer / 100 : 0;
  document.querySelector('meta[name="theme-color"]').content = night ? '#05040C' : '#1E0108';
}

/* ---------- Estado de red y GPS ---------- */
function showNetwork() {
  $('net').dataset.state = navigator.onLine ? 'on' : 'off';
  $('net').setAttribute('aria-label', navigator.onLine ? 'Con conexión' : 'Sin conexión');
}

const GPS_LABELS = { off: 'GPS inactivo', search: 'Buscando GPS', fix: 'GPS activo', denied: 'Ubicación sin permiso' };
export function showGps(state) {
  $('gps').dataset.state = state;
  $('gps').setAttribute('aria-label', GPS_LABELS[state]);
}

/* ---------- Navegación entre vistas ---------- */
const view = { current: 'home', main: 'home', module: null, cleanup: null };
export const currentView = () => (view.current === 'module' ? view.module : view.current);

function show(name) {
  if (view.cleanup) {
    const { cleanup } = view;
    view.cleanup = null;
    cleanup();
  }
  view.current = name;
  view.module = null;
  $('view-home').hidden = name !== 'home';
  $('view-dash').hidden = name !== 'dash';
  $('view-module').hidden = name !== 'module';
  const label = name === 'home' ? 'Abrir Dashboard' : name === 'dash' ? 'Abrir aplicaciones' : 'Volver';
  $('home-button').setAttribute('aria-label', label);
  bus.emit('view', name);
}

export function showMain(name = view.main) {
  view.main = name;
  show(name);
  if (name === 'home') syncPage();
}

/* render(body, panel) dibuja el módulo y puede devolver una función de limpieza. */
export function showModule(id, title, render) {
  show('module');
  view.module = id;
  $('panel-title').hidden = false;
  $('panel-title').textContent = title;
  $('panel-tabs').replaceChildren();
  $('panel-actions').replaceChildren();
  const body = $('panel-body');
  body.className = 'panel-body';
  body.replaceChildren();
  body.scrollTop = 0;
  view.cleanup = render(body) || null;
}

/* Pestañas del módulo abierto. items: [[id, texto]]. */
export function setTabs(items, active, onSelect) {
  const buttons = items.map(([id, label]) => h('button', {
    'aria-pressed': String(id === active),
    onclick: () => {
      buttons.forEach((b, i) => b.setAttribute('aria-pressed', String(items[i][0] === id)));
      $('panel-body').scrollTop = 0;
      onSelect(id);
    }
  }, label));
  $('panel-tabs').replaceChildren(...buttons);
}

export const setActions = (...buttons) => $('panel-actions').replaceChildren(...buttons);

/* ---------- Cuadrícula ---------- */
const PER_PAGE = 8;
let page = 0;

export const appLabel = (id) => (id === 'auto' ? settings().carName : APPS.find((app) => app.id === id).label);

/* Mi Auto lleva el logo de la marca que aparece en el nombre que cada persona le puso. */
const iconOf = (id) => (id === 'auto' && /\b(vw|volkswagen)\b/i.test(settings().carName) ? 'volkswagen' : id);

function renderGrid(onOpen) {
  const pages = [];
  for (let i = 0; i < APPS.length; i += PER_PAGE) {
    pages.push(h('div', { class: 'page' }, APPS.slice(i, i + PER_PAGE).map((app) =>
      h('button', { class: 'app', onclick: () => onOpen(app.id) },
        appTile(iconOf(app.id)),
        h('span', { class: 'pill', 'data-label': app.id }, appLabel(app.id))))));
  }
  $('pages').replaceChildren(...pages);
  $('dots').replaceChildren(...pages.map((_, i) => h('button', {
    'aria-label': `Página ${i + 1}`,
    onclick: () => $('pages').scrollTo({ left: i * $('pages').clientWidth, behavior: 'smooth' })
  }, h('i'))));
  markPage();
}

function markPage() {
  [...$('dots').children].forEach((dot, i) => dot.setAttribute('aria-current', String(i === page)));
}

/* Al girar el teléfono o volver a la cuadrícula se conserva la página. */
function syncPage() {
  $('pages').scrollTo({ left: page * $('pages').clientWidth, behavior: 'instant' });
}

function renderDock(onOpen) {
  $('dock-apps').replaceChildren(...settings().dockApps.map((id) =>
    h('button', { 'aria-label': appLabel(id), onclick: () => onOpen(id) }, appTile(iconOf(id)))));
}

/* ---------- Inicio ---------- */
export function startShell(onOpen) {
  $('net').append(symbol('signal'));
  $('gps').append(symbol('gps'));
  $('home-button').append(symbol('switcher'));
  $('rotate-icon').append(symbol('rotate'));

  renderGrid(onOpen);
  renderDock(onOpen);
  applyTheme();
  showNetwork();
  showGps('off');
  tick();
  setInterval(tick, 1000);

  $('pages').addEventListener('scroll', () => {
    const width = $('pages').clientWidth;
    if (!width) return;
    const next = Math.round($('pages').scrollLeft / width);
    if (next !== page) {
      page = next;
      markPage();
    }
  }, { passive: true });
  new ResizeObserver(() => { if (view.current === 'home') syncPage(); }).observe($('stage'));

  $('home-button').addEventListener('click', () => {
    if (view.current === 'module') showMain();
    else showMain(view.current === 'home' ? 'dash' : 'home');
  });

  const network = () => { showNetwork(); bus.emit('network', navigator.onLine); };
  window.addEventListener('online', network);
  window.addEventListener('offline', network);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') tick(); });

  bus.on('data:settings', () => {
    applyTheme();
    renderDock(onOpen);
    document.querySelectorAll('[data-label="auto"]').forEach((el) => {
      if (el.textContent === settings().carName) return;
      el.textContent = settings().carName;
      el.previousElementSibling.replaceWith(appTile(iconOf('auto')));
    });
    $('clock').textContent = '';
    tick();
  });
  bus.on('storage-error', () => toast('El iPhone no pudo guardar el cambio. Puede faltar espacio.'));

  /* Safari ignora user-scalable=no con dos dedos; el mapa maneja su propio zoom. */
  document.addEventListener('gesturestart', (event) => event.preventDefault());
}
