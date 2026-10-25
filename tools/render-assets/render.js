// Gera os PNGs do app a partir de SVG. Roda fora do projeto, em /tmp/render
// (ver setup.sh). Uso: node render.js <raiz do projeto>
//
// O logotipo e o icone vem dos vetores oficiais do jellyfin-androidtv
// (res/drawable/app_logo.xml e app_icon_foreground.xml); o texto "jellyfin" do
// logotipo esta em wordmark.path. Arte do Jellyfin: CC BY-SA 4.0.
const fs = require('fs');
const path = require('path');
const { Resvg } = require('@resvg/resvg-js');

const DEST = process.argv[2];
if (!DEST) throw new Error('uso: node render.js <raiz do projeto>');

const out = (rel, svg, width) => {
  const png = new Resvg(svg, { fitTo: { mode: 'width', value: width } }).render().asPng();
  const file = path.join(DEST, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, png);
  console.log(`${rel}  ${width}px  ${png.length} bytes`);
};

// --- Logotipo do Jellyfin (de jellyfin-androidtv: app_logo.xml / app_icon_foreground.xml) ---
const GRAD = (id, x1, y1, x2, y2) => `
  <linearGradient id="${id}" gradientUnits="userSpaceOnUse" x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}">
    <stop offset="0" stop-color="#AA5CC3"/><stop offset="1" stop-color="#00A4DC"/>
  </linearGradient>`;

const MARK_INNER = 'M24.71,49.16c-1.55,-3.12 8.63,-21.57 11.79,-21.57 3.17,0 13.32,18.49 11.79,21.57 -1.53,3.08 -22.02,3.12 -23.58,0z';
const MARK_OUTER = 'M0.98,65C-3.69,55.61 26.98,0 36.5,0c9.53,0 40.15,55.71 35.53,65s-66.37,9.39 -71.04,0m12.26,-8.15c3.07,6.15 43.52,6.08 46.55,0 3.03,-6.09 -17.03,-42.59 -23.27,-42.59S10.17,50.69 13.23,56.85z';
const WORDMARK = fs.readFileSync(path.join(__dirname, 'wordmark.path'), 'utf8').trim();

const logoFull = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 252 72">
  <defs>${GRAD('g', 12.5, 30, 72.5, 63)}</defs>
  <path fill="url(#g)" d="${MARK_INNER}"/>
  <path fill="url(#g)" fill-rule="evenodd" d="${MARK_OUTER}"/>
  <path fill="#FFFFFF" d="${WORDMARK}"/>
</svg>`;

const logoMark = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-2 -2 77 74">
  <defs>${GRAD('g', 12.5, 30, 72.5, 63)}</defs>
  <path fill="url(#g)" d="${MARK_INNER}"/>
  <path fill="url(#g)" fill-rule="evenodd" d="${MARK_OUTER}"/>
</svg>`;

// Icone do launcher: fundo do app_icon_background + marca centralizada.
const appIcon = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 108 108">
  <defs>${GRAD('g', 40.67, 48.67, 74, 67)}</defs>
  <rect width="108" height="108" fill="#000B25"/>
  <g transform="translate(54 54) scale(1.45) translate(-54 -52)">
    <path fill="url(#g)" d="M47.45,59.31C46.59,57.58 52.24,47.33 54,47.33C55.76,47.33 61.4,57.6 60.55,59.31C59.7,61.02 48.31,61.04 47.45,59.31Z"/>
    <path fill="url(#g)" fill-rule="evenodd" d="M34.27,68.11C31.67,62.89 48.71,32 54,32C59.3,32 76.31,62.95 73.74,68.11C71.17,73.27 36.87,73.33 34.27,68.11ZM41.08,63.58C42.78,67 65.25,66.96 66.94,63.58C68.62,60.2 57.47,39.92 54.01,39.92C50.54,39.92 39.37,60.16 41.08,63.58Z"/>
  </g>
</svg>`;

// --- Icones (Material Icons, Apache 2.0), brancos: o app pinta com tintColor ---
const icon = d => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path fill="#FFFFFF" d="${d}"/></svg>`;
const ICONS = {
  play: 'M8 5v14l11-7z',
  pause: 'M6 19h4V5H6v14zm8-14v14h4V5h-4z',
  replay: 'M12 5V1L7 6l5 5V7c3.31 0 6 2.69 6 6s-2.69 6-6 6-6-2.69-6-6H4c0 4.42 3.58 8 8 8s8-3.58 8-8-3.58-8-8-8z',
  check: 'M9 16.17L4.83 12l-1.42 1.41L9 19 21 7l-1.41-1.41z',
  subtitles: 'M20 4H4c-1.1 0-2 .9-2 2v12c0 1.1.9 2 2 2h16c1.1 0 2-.9 2-2V6c0-1.1-.9-2-2-2zM4 12h4v2H4v-2zm10 6H4v-2h10v2zm6 0h-4v-2h4v2zm0-4H10v-2h10v2z',
  logout: 'M17 7l-1.41 1.41L18.17 11H8v2h10.17l-2.58 2.58L17 17l5-5zM4 5h8V3H4c-1.1 0-2 .9-2 2v14c0 1.1.9 2 2 2h8v-2H4V5z',
  forward: 'M4 18l8.5-6L4 6v12zm9-12v12l8.5-6L13 6z',
  rewind: 'M11 18V6l-8.5 6 8.5 6zm.5-6l8.5 6V6l-8.5 6z',
  back: 'M20 11H7.83l5.59-5.59L12 4l-8 8 8 8 1.41-1.41L7.83 13H20v-2z',
  server: 'M20 13H4c-.55 0-1 .45-1 1v6c0 .55.45 1 1 1h16c.55 0 1-.45 1-1v-6c0-.55-.45-1-1-1zM7 19c-1.1 0-2-.9-2-2s.9-2 2-2 2 .9 2 2-.9 2-2 2zM20 3H4c-.55 0-1 .45-1 1v6c0 .55.45 1 1 1h16c.55 0 1-.45 1-1V4c0-.55-.45-1-1-1zM7 9c-1.1 0-2-.9-2-2s.9-2 2-2 2 .9 2 2-.9 2-2 2z',
  person: 'M12 12c2.21 0 4-1.79 4-4s-1.79-4-4-4-4 1.79-4 4 1.79 4 4 4zm0 2c-2.67 0-8 1.34-8 4v2h16v-2c0-2.66-5.33-4-8-4z',
  tv: 'M21 3H3c-1.1 0-2 .9-2 2v12c0 1.1.9 2 2 2h5v2h8v-2h5c1.1 0 1.99-.9 1.99-2L23 5c0-1.1-.9-2-2-2zm0 14H3V5h18v12z',
};

// --- Degrades, com a cor JA no PNG ---
// Primeira versao era branca e pintada com tintColor: no simulador a borda do
// PNG aparecia como um retangulo, e nao ha garantia de como o Vega aplica
// tintColor sobre alfa. Cor embutida nao depende de nada.
// BG tem de ser igual a colors.background (src/theme.ts).
const BG = '#101010';
// Curva suave (ease) em vez de linear: o linear deixa uma "quina" visivel onde
// o degrade encontra a cor solida.
const stops = (color, from, to) => {
  const n = 12;
  return Array.from({ length: n + 1 }, (_, i) => {
    const t = i / n;
    const eased = t * t * (3 - 2 * t);
    const a = from + (to - from) * eased;
    return `<stop offset="${t}" stop-color="${color}" stop-opacity="${a.toFixed(3)}"/>`;
  }).join('');
};
const vertical = (color, from, to) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 4 256">
  <defs><linearGradient id="f" x1="0" y1="0" x2="0" y2="1">${stops(color, from, to)}</linearGradient></defs>
  <rect width="4" height="256" fill="url(#f)"/></svg>`;
const horizontal = (color, from, to) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 256 4">
  <defs><linearGradient id="f" x1="0" y1="0" x2="1" y2="0">${stops(color, from, to)}</linearGradient></defs>
  <rect width="256" height="4" fill="url(#f)"/></svg>`;

out('assets/image/app_icon.png', appIcon, 512);
out('src/assets/logo.png', logoFull, 504);
out('src/assets/logo-mark.png', logoMark, 256);
// Backdrops se dissolvem no fundo da tela: pela esquerda, por baixo e (atras do
// cabecalho da Home) por cima.
out('src/assets/fade-left.png', horizontal(BG, 1, 0), 256);
out('src/assets/fade-bottom.png', vertical(BG, 0, 1), 4);
out('src/assets/fade-top.png', vertical(BG, 0.85, 0), 4);
// Rodape do player: preto sobre o video.
out('src/assets/fade-player.png', vertical('#000000', 0, 0.92), 4);
for (const [name, d] of Object.entries(ICONS)) out(`src/assets/icons/${name}.png`, icon(d), 72);
