/* CarDash: todos los SVG de la interfaz.
   Cada dibujo es una constante propia de este archivo; aquí nunca entra texto del usuario ni de internet. */

let serial = 0;

const PHONE = 'M19.5 25.5C20.5 20.5 29.5 15.8 33.6 17.6C37.6 20.4 42.4 29.6 43.2 33.8C43.6 38 37 41 36.6 44.6C38.6 52.4 49.6 62.8 57 64.6C60.6 64.6 62.4 58 66.4 57.4C71 58 80 63 82.6 66.6C84.6 70.8 79.4 80 74.2 81.8C62 84.4 46.6 76.6 34.6 64.6C22.8 52.4 16.6 37.8 19.5 25.5Z';

const MAP_ART = `
  <rect width="100" height="100" fill="#5CC65A"/>
  <path d="M0 0H24V46L0 34Z" fill="#74D26B"/>
  <path d="M0 48L22 58V100H0Z" fill="#F0A3DC"/>
  <path d="M52 60L100 80V100H52Z" fill="#FFD23F"/>
  <path d="M52 74L100 100H72L52 89Z" fill="#FFB02E"/>
  <circle cx="98" cy="0" r="39" fill="#fff"/><circle cx="98" cy="0" r="33" fill="#D9CFD6"/><circle cx="98" cy="0" r="19" fill="#fff"/><circle cx="98" cy="0" r="14" fill="#74D26B"/>
  <path d="M-4 26L104 82V97L-4 41Z" fill="#fff"/>
  <path d="M22 0H52V100H22Z" fill="#fff"/>
  <path d="M27 0H47V52H27Z" fill="#1E78D6"/>`;

const NAV_BADGE = (x, y, r) => `
  <circle cx="${x}" cy="${y}" r="${r}" fill="#fff"/><circle cx="${x}" cy="${y}" r="${r - 3.4}" fill="#0A84FF"/>
  <path d="M${x} ${y - r * 0.56}L${x + r * 0.43} ${y + r * 0.5}L${x} ${y + r * 0.24}L${x - r * 0.43} ${y + r * 0.5}Z" fill="#fff" stroke="#fff" stroke-width="1.6" stroke-linejoin="round"/>`;

const GEAR_TEETH = Array.from({ length: 12 }, (_, i) =>
  `<rect x="45.4" y="12" width="9.2" height="15" rx="2.6" transform="rotate(${i * 30} 50 50)"/>`).join('');

/* Íconos de app. bg es el fondo del squircle; art, el dibujo en un lienzo de 100 × 100. */
export const APP_ICONS = {
  telefono: { bg: 'linear-gradient(180deg,#5BE168,#1BC847)', art: `<path d="${PHONE}" fill="#fff" transform="translate(3 3) scale(.94)"/>` },
  musica: {
    bg: 'linear-gradient(180deg,#FF5D6E,#F42C4E)',
    art: `<path d="M36 26.4Q36 22.6 39.8 21.7L69.6 15Q73.6 14.2 73.6 18V67H68.2V33.4L41.4 39.4V75H36Z" fill="#fff"/>
      <ellipse cx="30.6" cy="75.4" rx="10.8" ry="8.6" transform="rotate(-14 30.6 75.4)" fill="#fff"/>
      <ellipse cx="62.8" cy="68" rx="10.8" ry="8.6" transform="rotate(-14 62.8 68)" fill="#fff"/>`
  },
  mapas: { bg: '#5CC65A', art: MAP_ART + NAV_BADGE(37, 61, 24) },
  mensajes: {
    bg: 'linear-gradient(180deg,#5BE168,#1BC847)',
    art: '<path d="M50 17C71 17 87.5 30.2 87.5 47C87.5 63.8 71 77 50 77C45.6 77 41.4 76.4 37.5 75.4C34.5 79 30 81.8 25.6 82.6C24.6 82.8 24.2 81.6 25 80.9C27.6 78.6 29.2 75.4 29.2 71.6C18.9 66.2 12.5 57.2 12.5 47C12.5 30.2 29 17 50 17Z" fill="#fff"/>'
  },
  reproduciendo: {
    bg: '#FFFFFF',
    art: `<defs><linearGradient id="@" gradientUnits="userSpaceOnUse" x1="0" y1="24" x2="0" y2="76"><stop offset="0" stop-color="#FF5E3A"/><stop offset=".45" stop-color="#FF2D55"/><stop offset="1" stop-color="#AF52DE"/></linearGradient></defs>
      <g fill="url(#@)" class="eq"><rect x="26.2" y="24" width="5.8" height="52" rx="2.9"/><rect x="37.8" y="29.4" width="5.8" height="41.2" rx="2.9"/><rect x="49.4" y="35.6" width="5.8" height="28.8" rx="2.9"/><rect x="61" y="41" width="5.8" height="18" rx="2.9"/><rect x="72.6" y="47.1" width="5.8" height="5.8" rx="2.9"/></g>`
  },
  auto: {
    bg: 'linear-gradient(180deg,#465B63,#1B252A)',
    art: `<defs><linearGradient id="@" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff"/><stop offset="1" stop-color="#C3CCD1"/></linearGradient></defs>
      <g fill="none" stroke="url(#@)" stroke-width="5" stroke-linecap="round" stroke-linejoin="round">
        <path d="M27 48L33 33.5Q34.6 30 38.4 30H61.6Q65.4 30 67 33.5L73 48"/>
        <path d="M23 48H77Q82 48 82 53V64Q82 67 79 67H21Q18 67 18 64V53Q18 48 23 48Z"/>
        <path d="M41 58H59"/><path d="M26.5 67.5V73.5M73.5 67.5V73.5"/></g>
      <circle cx="29" cy="57.6" r="3.6" fill="#fff"/><circle cx="71" cy="57.6" r="3.6" fill="#fff"/>`
  },
  /* Marca del auto. Trazado de Simple Icons (CC0); la marca pertenece a Volkswagen. */
  volkswagen: { bg: 'linear-gradient(180deg,#2458A6,#001E50)', art: `<path d="M12 0C5.36 0 0 5.36 0 12S5.36 24 12 24 24 18.64 24 12 18.64 0 12 0M12 1.41C13.2 1.41 14.36 1.63 15.43 2L12.13 9.13C12.09 9.17 12.09 9.26 12 9.26S11.91 9.17 11.87 9.13L8.57 2C9.64 1.63 10.8 1.42 12 1.42M6.9 2.74L10.72 10.97C10.8 11.14 10.89 11.19 11 11.19H13C13.12 11.19 13.2 11.14 13.29 10.97L17.06 2.74C18.64 3.64 20 4.93 20.96 6.47L15.6 16.84C15.56 16.93 15.5 16.97 15.47 16.97C15.39 16.97 15.39 16.89 15.34 16.84L13.29 12.3C13.2 12.13 13.12 12.09 13 12.09H11C10.89 12.09 10.8 12.13 10.71 12.3L8.66 16.84C8.61 16.89 8.62 16.97 8.53 16.97C8.44 16.97 8.44 16.89 8.4 16.84L3 6.47C3.94 4.93 5.32 3.64 6.9 2.74M2.06 8.53L8.23 20.53C8.31 20.7 8.4 20.83 8.62 20.83C8.83 20.83 8.91 20.7 9 20.53L11.87 14.14C11.91 14.06 11.96 14 12 14C12.09 14 12.09 14.1 12.13 14.14L15.04 20.53C15.13 20.7 15.21 20.83 15.43 20.83C15.64 20.83 15.73 20.7 15.81 20.53L22 8.53C22.37 9.6 22.59 10.76 22.59 12C22.54 17.79 17.79 22.59 12 22.59C6.21 22.59 1.46 17.79 1.46 12C1.46 10.8 1.67 9.65 2.06 8.53Z" fill="#fff" transform="translate(17 17) scale(2.75)"/>` },
  radios: {
    bg: 'linear-gradient(180deg,#CF5EFF,#8920E5)',
    art: `<g fill="none" stroke="#fff" stroke-width="5.2" stroke-linecap="round">
        <path d="M31.4 73.6A33.6 33.6 0 1 1 68.6 73.6"/><path d="M36.2 60.4A21 21 0 1 1 63.8 60.4"/></g>
      <circle cx="50" cy="44.6" r="8.8" fill="#fff"/>
      <path d="M50 57C55.6 57 59.4 59.6 58.8 64.6L56.9 81C56.4 85.4 54 88 50 88C46 88 43.6 85.4 43.1 81L41.2 64.6C40.6 59.6 44.4 57 50 57Z" fill="#fff"/>`
  },
  agenda: {
    bg: 'linear-gradient(180deg,#FFB300,#FF6A00)',
    art: `<path d="M48.4 29.6C43 24 30 21.8 19.6 25C17.4 25.7 16.4 27 16.4 29.2V73.6C16.4 76 18 77 20.2 76.4C30 74 41 74.6 48.4 78.4Z" fill="#fff"/>
      <path d="M51.6 29.6C57 24 70 21.8 80.4 25C82.6 25.7 83.6 27 83.6 29.2V73.6C83.6 76 82 77 79.8 76.4C70 74 59 74.6 51.6 78.4Z" fill="#fff"/>`
  },
  waze: {
    bg: '#33CCFF',
    art: `<path d="M53 20C71.4 20 83 32.4 83 48C83 63.6 71 75.4 54 75.4H42C31 75.4 22.6 70.6 18.6 63.8C17.6 62 18.6 60.6 20.4 60.2C24.4 59.2 26 56.4 26 51.4V47C26 31.6 37 20 53 20Z" fill="#fff" stroke="#17191C" stroke-width="4" stroke-linejoin="round"/>
      <circle cx="46.4" cy="42" r="3.8" fill="#17191C"/><circle cx="66.6" cy="42" r="3.8" fill="#17191C"/>
      <path d="M44 53.4C47 60.4 52 63 57 63C62 63 66.8 60.4 69.4 53.4" fill="none" stroke="#17191C" stroke-width="3.8" stroke-linecap="round"/>
      <circle cx="40" cy="77" r="7.4" fill="#17191C"/><circle cx="65.4" cy="77" r="7.4" fill="#17191C"/>`
  },
  googlemaps: {
    bg: '#FFFFFF',
    art: `<defs><clipPath id="@"><path d="M50 12C33 12 21 24.6 21 40.4C21 59 41.6 68.4 47 86C47.8 88.8 52.2 88.8 53 86C58.4 68.4 79 59 79 40.4C79 24.6 67 12 50 12Z"/></clipPath></defs>
      <g clip-path="url(#@)"><rect width="100" height="100" fill="#34A853"/><path d="M0 0H60L22 47L0 56Z" fill="#EA4335"/><path d="M52 0H100V60L50 40Z" fill="#4285F4"/><path d="M50 41L88 0L100 24L38 74L16 62Z" fill="#4285F4"/><path d="M14 52L42 26L60 50L36 76Z" fill="#FBBC04"/><path d="M10 0H53L50 40L22 50L10 60Z" fill="#EA4335"/></g>
      <circle cx="50" cy="40" r="11" fill="#fff"/>`
  },
  applemaps: { bg: '#5CC65A', art: `<g transform="translate(100 0) scale(-1 1)">${MAP_ART}</g>${NAV_BADGE(50, 52, 27)}` },
  spotify: {
    bg: '#191414',
    art: `<circle cx="50" cy="50" r="34" fill="#1ED760"/><g fill="none" stroke="#191414" stroke-linecap="round"><path d="M30 39.4C43 35.6 59 37 71 43.6" stroke-width="6.4"/><path d="M32 51.4C43 48.4 56.6 49.6 67 55.4" stroke-width="5.4"/><path d="M34 62.6C43 60.4 54 61.4 63 66.2" stroke-width="4.6"/></g>`
  },
  whatsapp: {
    bg: 'linear-gradient(180deg,#5FF777,#1FC23F)',
    art: `<path d="M50.6 17C69 17 83.6 31.6 83.6 49.6C83.6 67.6 69 82.2 50.6 82.2C45 82.2 39.8 80.8 35.2 78.4L17.4 83L22.2 65.8C19.4 61 17.8 55.6 17.8 49.6C17.8 31.6 32.4 17 50.6 17Z" fill="none" stroke="#fff" stroke-width="6" stroke-linejoin="round"/>
      <path d="${PHONE}" fill="#fff" transform="translate(23.4 22.4) scale(.54)"/>`
  },
  clima: {
    bg: 'linear-gradient(180deg,#4AA8F5,#1B6FE0)',
    art: `<circle cx="39" cy="39" r="17" fill="#FFD60A"/><path d="M36 76C25.6 76 18 69.4 18 60.4C18 51.8 24.8 45.4 33.6 45.2C37.2 36.8 44.8 31.6 54 31.6C65.4 31.6 74 39.4 75.4 50C82.4 51.2 87 56.4 87 63C87 70.6 81 76 72.6 76Z" fill="#fff" transform="translate(4 5) scale(.96)"/>`
  },
  voz: {
    bg: 'linear-gradient(160deg,#5E5CE6,#BF5AF2)',
    art: `<rect x="38" y="16" width="24" height="42" rx="12" fill="#fff"/><path d="M27 46V48C27 61 37 70 50 70C63 70 73 61 73 48V46M50 71V83M37 84H63" fill="none" stroke="#fff" stroke-width="5.6" stroke-linecap="round"/>`
  },
  ajustes: {
    bg: 'linear-gradient(180deg,#A5A8AE,#6B6F76)',
    art: `<g fill="#fff">${GEAR_TEETH}</g><circle cx="50" cy="50" r="25" fill="none" stroke="#fff" stroke-width="7"/><circle cx="50" cy="50" r="8.4" fill="none" stroke="#fff" stroke-width="5"/><path d="M50 41V26M57.8 54.5L70.8 62M42.2 54.5L29.2 62" stroke="#fff" stroke-width="5"/>`
  }
};

const line = (d) => `<path d="${d}" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>`;
const solid = (d) => `<path d="${d}" fill="currentColor"/>`;
const CLOUD = 'M7.4 18.4C4.6 18.4 2.6 16.6 2.6 14.2C2.6 11.9 4.4 10.2 6.7 10.1C7.7 7.9 9.7 6.5 12.1 6.5C15.1 6.5 17.4 8.6 17.8 11.4C19.7 11.7 21 13.1 21 14.9C21 16.9 19.4 18.4 17.2 18.4Z';
const CLOUD_HIGH = `<path d="${CLOUD}" fill="var(--cloud)" transform="translate(0 -3.4)"/>`;
const SUN = '<circle cx="12" cy="12" r="4.8" fill="#FFB800"/><path d="M12 2.4V4.6M12 19.4V21.6M2.4 12H4.6M19.4 12H21.6M5.2 5.2L6.8 6.8M17.2 17.2L18.8 18.8M5.2 18.8L6.8 17.2M17.2 6.8L18.8 5.2" stroke="#FFB800" stroke-width="2" stroke-linecap="round"/>';
const DROPS = (d) => `<path d="${d}" fill="none" stroke="#2C9BF0" stroke-width="2" stroke-linecap="round"/>`;

/* Símbolos de 24 × 24 que toman el color del texto. */
export const SYMBOLS = {
  switcher: '<rect x="0" y="0" width="22.6" height="24" rx="2.6" fill="currentColor"/><rect x="25.4" y="0" width="22.6" height="6.4" rx="2.6" fill="currentColor"/><rect x="25.4" y="8.8" width="22.6" height="6.4" rx="2.6" fill="currentColor"/><rect x="25.4" y="17.6" width="22.6" height="6.4" rx="2.6" fill="currentColor"/>',
  signal: '<rect x="1" y="15" width="4.2" height="6" rx="1.1" fill="currentColor"/><rect x="7" y="11.6" width="4.2" height="9.4" rx="1.1" fill="currentColor"/><rect x="13" y="7.8" width="4.2" height="13.2" rx="1.1" fill="currentColor"/><rect x="19" y="3.6" width="4.2" height="17.4" rx="1.1" fill="currentColor"/>',
  gps: solid('M21.4 2.7L13.7 21.2C13.3 22.2 11.9 22.1 11.6 21.1L9.7 14.3L2.9 12.4C1.9 12.1 1.8 10.7 2.8 10.3L21.3 2.6Z'),
  play: solid('M6.4 4.2C6.4 2.9 7.8 2.1 8.9 2.8L20.6 10.4C21.7 11.1 21.7 12.9 20.6 13.6L8.9 21.2C7.8 21.9 6.4 21.1 6.4 19.8Z'),
  pause: '<rect x="5" y="3" width="5" height="18" rx="1.6" fill="currentColor"/><rect x="14" y="3" width="5" height="18" rx="1.6" fill="currentColor"/>',
  next: solid('M2 6.2C2 5 3.3 4.3 4.3 5L11.6 10.2V6.2C11.6 5 12.9 4.3 13.9 5L20.6 9.8V5.6H22.6V18.4H20.6V14.2L13.9 19C12.9 19.7 11.6 19 11.6 17.8V13.8L4.3 19C3.3 19.7 2 19 2 17.8Z'),
  search: line('M10.5 17.5A7 7 0 1 0 10.5 3.5A7 7 0 0 0 10.5 17.5ZM15.6 15.6L20.8 20.8'),
  plus: line('M12 4.5V19.5M4.5 12H19.5'),
  minus: line('M4.5 12H19.5'),
  close: line('M6 6L18 18M18 6L6 18'),
  trash: line('M4.5 6.5H19.5M9.5 6.5V4H14.5V6.5M6.5 6.5L7.4 20H16.6L17.5 6.5M10.2 10.5V16M13.8 10.5V16'),
  edit: line('M4.5 19.5L5.6 15L16.2 4.4A1.8 1.8 0 0 1 18.8 4.4L19.6 5.2A1.8 1.8 0 0 1 19.6 7.8L9 18.4Z'),
  star: solid('M12 2.6L14.9 8.6L21.5 9.5L16.7 14.1L17.9 20.7L12 17.5L6.1 20.7L7.3 14.1L2.5 9.5L9.1 8.6Z'),
  house: solid('M11 3.3Q12 2.5 13 3.3L21 10.1Q21.6 10.7 21.2 11.3Q20.8 11.7 20.1 11.7H19.4V19.2Q19.4 20.8 17.8 20.8H14.4V14.6H9.6V20.8H6.2Q4.6 20.8 4.6 19.2V11.7H3.9Q3.2 11.7 2.8 11.3Q2.4 10.7 3 10.1Z'),
  briefcase: solid('M8 6.6V5.4Q8 3.4 10 3.4H14Q16 3.4 16 5.4V6.6H19.4Q21.4 6.6 21.4 8.6V12.2H2.6V8.6Q2.6 6.6 4.6 6.6ZM10 6.6H14V5.4H10ZM2.6 13.8H10.4V15.4H13.6V13.8H21.4V18.4Q21.4 20.4 19.4 20.4H4.6Q2.6 20.4 2.6 18.4Z'),
  pin: solid('M12 2.2C7.8 2.2 4.6 5.4 4.6 9.5C4.6 14.6 10.6 18.8 11.4 21.2C11.6 21.9 12.4 21.9 12.6 21.2C13.4 18.8 19.4 14.6 19.4 9.5C19.4 5.4 16.2 2.2 12 2.2ZM12 12.4A2.9 2.9 0 1 1 12 6.6A2.9 2.9 0 0 1 12 12.4Z'),
  phone: `<path d="${PHONE}" fill="currentColor" transform="scale(.24)"/>`,
  message: solid('M12 3.4C17.2 3.4 21.4 6.9 21.4 11.2C21.4 15.5 17.2 19 12 19C10.9 19 9.9 18.9 8.9 18.6C7.8 19.8 6.2 20.6 4.6 20.8C5.4 19.9 5.9 18.7 5.9 17.4C3.9 16 2.6 13.7 2.6 11.2C2.6 6.9 6.8 3.4 12 3.4Z'),
  backspace: line('M8.4 5H19.4Q21.4 5 21.4 7V17Q21.4 19 19.4 19H8.4L2.6 12ZM11.4 9.4L16.6 14.6M16.6 9.4L11.4 14.6'),
  mic: line('M12 3A3 3 0 0 0 9 6V11A3 3 0 0 0 15 11V6A3 3 0 0 0 12 3ZM5.6 10.6V11A6.4 6.4 0 0 0 18.4 11V10.6M12 17.6V21M8.4 21H15.6'),
  fuel: line('M5 20.4V5Q5 3.4 6.6 3.4H12Q13.6 3.4 13.6 5V20.4M3.4 20.4H15.2M7.4 6.4H11.2V10.2H7.4ZM13.6 12.4H15.4Q16.8 12.4 16.8 13.8V16.4A1.7 1.7 0 0 0 20.2 16.4V8.6L17.4 5.8'),
  parking: line('M4 4H20V20H4ZM9.6 16.4V7.8H12.8A2.6 2.6 0 0 1 12.8 13H9.6'),
  pharmacy: line('M9 3.6H15V9H20.4V15H15V20.4H9V15H3.6V9H9Z'),
  cart: line('M2.6 4H5L7.4 15H18L20.4 7H5.8M8.6 19.6H8.7M16.6 19.6H16.7'),
  food: line('M7 3V21M4.4 3V8.4A2.6 2.6 0 0 0 9.6 8.4V3M16.6 21V3C14.4 4.4 13.4 7.4 13.4 10.6V13.4H16.6'),
  rotate: line('M4 10.6H20Q21.8 10.6 21.8 12.4V19.2Q21.8 21 20 21H4Q2.2 21 2.2 19.2V12.4Q2.2 10.6 4 10.6ZM5.4 7.4A8 8 0 0 1 17.4 5.6M17.8 2.2V6H14'),
  turn: line('M4.4 10.4A8 8 0 0 1 18.6 7.4M19.6 13.6A8 8 0 0 1 5.4 16.6M19 3.2V7.8H14.4M5 20.8V16.2H9.6'),
  shortcut: line('M12 3.4L20.4 8L12 12.6L3.6 8ZM3.6 12.2L12 16.8L20.4 12.2M3.6 16.2L12 20.8L20.4 16.2'),
  upload: line('M12 15.4V3.8M7.6 8L12 3.6L16.4 8M4 14.6V19Q4 20.4 5.4 20.4H18.6Q20 20.4 20 19V14.6'),
  calendar: line('M4 6.4Q4 5 5.4 5H18.6Q20 5 20 6.4V19Q20 20.4 18.6 20.4H5.4Q4 20.4 4 19ZM4 9.8H20M8.4 3V6.6M15.6 3V6.6'),
  route: line('M6 20.4A2.4 2.4 0 1 0 6 15.6A2.4 2.4 0 0 0 6 20.4ZM18 8.4A2.4 2.4 0 1 0 18 3.6A2.4 2.4 0 0 0 18 8.4ZM8.4 18H15A3 3 0 0 0 15 12H9A3 3 0 0 1 9 6H15.6'),

  /* Maniobras */
  'm-straight': line('M12 21V4M6 9.6L12 3.6L18 9.6'),
  'm-right': line('M6 21V12.4Q6 8.6 9.8 8.6H19.4M14.4 3.4L19.8 8.6L14.4 13.8'),
  'm-uturn': line('M6.4 21V9A5 5 0 0 1 16.4 9V16.6M11.8 12.4L16.4 17L21 12.4'),
  'm-roundabout': line('M12 21V16.4M12 16.4A4.6 4.6 0 1 1 16.6 11.8H21M18 8.6L21.2 11.8L18 15'),
  'm-arrive': line('M6 21V3.6H18.4L15.4 8L18.4 12.4H6'),

  /* Clima */
  'w-sun': SUN,
  'w-moon': '<path d="M19.6 14.6A8.4 8.4 0 0 1 9.4 4.4A8.4 8.4 0 1 0 19.6 14.6Z" fill="#F4C95D"/>',
  'w-partly': `<g transform="translate(7 -.6) scale(.68)">${SUN}</g><path d="${CLOUD}" fill="var(--cloud)" transform="translate(-1 2)"/>`,
  'w-partly-night': `<path d="M20.8 9.4A5.4 5.4 0 0 1 14.2 2.8A5.4 5.4 0 1 0 20.8 9.4Z" fill="#F4C95D"/><path d="${CLOUD}" fill="var(--cloud)" transform="translate(-1 2)"/>`,
  'w-cloud': `<path d="${CLOUD}" fill="var(--cloud)"/>`,
  'w-fog': CLOUD_HIGH + line('M4 18H20M7 21.4H17'),
  'w-drizzle': CLOUD_HIGH + DROPS('M8 18V19.4M12 19.6V21M16 18V19.4'),
  'w-rain': CLOUD_HIGH + DROPS('M8.4 17.6L7.2 21.4M12.6 17.6L11.4 21.4M16.8 17.6L15.6 21.4'),
  'w-snow': CLOUD_HIGH + '<g fill="#6FB8F2"><circle cx="8" cy="18.4" r="1.3"/><circle cx="12" cy="21" r="1.3"/><circle cx="16" cy="18.4" r="1.3"/></g>',
  'w-storm': CLOUD_HIGH + '<path d="M12.8 15.4L9.6 19.4H12L11 22.8L14.6 18.4H12.2Z" fill="#FFB800"/>'
};

function svgElement(viewBox, markup, className) {
  const template = document.createElement('template');
  serial += 1;
  template.innerHTML = `<svg viewBox="${viewBox}" class="${className}" aria-hidden="true" focusable="false">${markup.replaceAll('@', `i${serial}`)}</svg>`;
  return template.content.firstElementChild;
}

/* Squircle completo de una app. */
export function appTile(id) {
  const icon = APP_ICONS[id];
  const tile = document.createElement('span');
  tile.className = 'tile';
  tile.dataset.icon = id;
  tile.style.background = icon.bg;
  tile.append(svgElement('0 0 100 100', icon.art, 'tile-art'));
  return tile;
}

/* Símbolo suelto. mirror lo refleja (giros a la izquierda, pista anterior). */
export function symbol(name, { mirror = false, rotate = 0 } = {}) {
  const el = svgElement(name === 'switcher' ? '0 0 48 24' : '0 0 24 24', SYMBOLS[name], 'sym');
  if (mirror) el.style.transform = 'scaleX(-1)';
  if (rotate) el.style.transform = `rotate(${rotate}deg)`;
  return el;
}
