// Testes da escolha de faixa de audio do proximo episodio, rodados em Node
// dentro do conteiner.
//
// Os casos vem de itens medidos no servidor do Joao: Succession T4E2 (Turco
// padrao + Ingles), Maquina de Guerra (PT-BR padrao + Ingles) e o catalogo
// (.strm, sem MediaStreams antes do PlaybackInfo).
//
// Uso: npm run test:node
const os = require('os');
const path = require('path');
const { execSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const OUT = path.join(os.tmpdir(), 'tracks-test');

execSync(
  `npx tsc src/player/tracks.ts --outDir ${OUT} --module commonjs --target es2020`,
  { cwd: ROOT, stdio: 'inherit' },
);
const T = require(path.join(OUT, 'tracks.js'));

let falhas = 0;
const check = (nome, real, esperado) => {
  const ok = JSON.stringify(real) === JSON.stringify(esperado);
  if (!ok) falhas++;
  console.log(`${ok ? 'ok  ' : 'FALHA'}  ${nome}`);
  if (!ok) console.log(`        esperado: ${JSON.stringify(esperado)}\n        obtido:   ${JSON.stringify(real)}`);
};

// Succession T4E3, como o servidor lista: video, audio turco (padrao), audio
// ingles, legendas.
const succ = [
  { Type: 'Video', Index: 0 },
  { Type: 'Audio', Index: 1, Language: 'tur', IsDefault: true },
  { Type: 'Audio', Index: 2, Language: 'eng' },
  { Type: 'Subtitle', Index: 3, Language: 'eng' },
];
check('ingles escolhido no atual -> faixa 2 no proximo', T.pickAudioIndex(succ, 'eng'), 2);
check('idioma em maiusculas casa igual', T.pickAudioIndex(succ, 'ENG'), 2);
check('legenda no mesmo idioma nao conta como audio', T.pickAudioIndex(succ, 'eng') !== 3, true);
check('idioma que o proximo nao tem -> servidor decide', T.pickAudioIndex(succ, 'por'), null);
check('sem idioma -> servidor decide', T.pickAudioIndex(succ, ''), null);
check('idioma nulo -> servidor decide', T.pickAudioIndex(succ, null), null);

// Duas faixas no mesmo idioma (ex.: 5.1 e comentario): a padrao ganha; sem
// padrao, a primeira.
const duas = [
  { Type: 'Audio', Index: 1, Language: 'por' },
  { Type: 'Audio', Index: 2, Language: 'por', IsDefault: true },
  { Type: 'Audio', Index: 3, Language: 'eng' },
];
check('duas no idioma: a padrao', T.pickAudioIndex(duas, 'por'), 2);
check('duas no idioma sem padrao: a primeira', T.pickAudioIndex(duas.map(s => ({ ...s, IsDefault: false })), 'por'), 1);

// Catalogo sob demanda: o .strm nao traz MediaStreams antes do PlaybackInfo.
check('sem streams (.strm) -> servidor decide', T.pickAudioIndex([], 'eng'), null);
check('streams ausentes -> servidor decide', T.pickAudioIndex(undefined, 'eng'), null);
check('faixa sem indice e ignorada', T.pickAudioIndex([{ Type: 'Audio', Language: 'eng' }], 'eng'), null);

console.log(falhas ? `\n${falhas} FALHA(S)` : '\ntodos os testes passaram');
process.exit(falhas ? 1 : 0);
