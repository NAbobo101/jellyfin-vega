// Testes do parser de legendas, rodados em Node dentro do conteiner.
//
// O ponto: este e o primeiro pedaco do caminho de legendas que da para provar
// SEM o aparelho. Tudo que tentamos antes so falhava na TV.
//
// Uso: npm run test:node
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const OUT = path.join(os.tmpdir(), 'subs-test');

// Compila o TS para CommonJS num diretorio temporario e carrega.
execSync(
  `npx tsc src/player/subtitles.ts --outDir ${OUT} --module commonjs --target es2020`,
  { cwd: ROOT, stdio: 'inherit' },
);
const { parseSubtitles, cueAt } = require(path.join(OUT, 'subtitles.js'));

let falhas = 0;
const check = (nome, real, esperado) => {
  const ok = JSON.stringify(real) === JSON.stringify(esperado);
  if (!ok) falhas++;
  console.log(`${ok ? 'ok  ' : 'FALHA'}  ${nome}`);
  if (!ok) console.log(`        esperado: ${JSON.stringify(esperado)}\n        obtido:   ${JSON.stringify(real)}`);
};

// --- 1. SRT basico -----------------------------------------------------------
const srt = `1
00:00:01,000 --> 00:00:03,500
Primeira linha
Segunda linha

2
00:00:04,000 --> 00:00:05,000
Outra cue
`;
const a = parseSubtitles(srt);
check('SRT: duas cues', a.length, 2);
check('SRT: tempos', [a[0].start, a[0].end], [1, 3.5]);
check('SRT: texto multilinha', a[0].text, 'Primeira linha\nSegunda linha');

// --- 2. O VTT REAL do servidor: BOM + Region + cue settings ------------------
// Este e o arquivo que fez o parser nativo do Vega desistir em silencio.
const real = fs.readFileSync(path.join(__dirname, 'fixtures', 'sub.vtt'), 'utf8');
const b = parseSubtitles(real);
check('VTT real: tem BOM', real.charCodeAt(0), 0xfeff);
check('VTT real: cues extraidas', b.length > 0, true);
check('VTT real: bloco Region ignorado', b.every(c => !c.text.startsWith('Region')), true);
check('VTT real: primeira cue', [b[0].start, b[0].end], [265.37, 268.623]);
check('VTT real: texto sem cue settings', b[0].text, 'You remember in the camp--');
console.log(`        (${b.length} cues do arquivo real do Jellyfin)`);

// --- 3. Ruido que precisa ser ignorado ---------------------------------------
check('VTT sem horas', parseSubtitles('WEBVTT\n\n01:02.000 --> 01:03.000\noi')[0].start, 62);
check('CRLF', parseSubtitles('1\r\n00:00:01,000 --> 00:00:02,000\r\noi\r\n')[0].text, 'oi');
check('markup removido', parseSubtitles('1\n00:00:01,000 --> 00:00:02,000\n<i>oi</i>')[0].text, 'oi');
check('ASS override removido', parseSubtitles('1\n00:00:01,000 --> 00:00:02,000\n{\\an8}oi')[0].text, 'oi');
check('cue invertida descartada', parseSubtitles('1\n00:00:05,000 --> 00:00:02,000\noi').length, 0);
check('lixo nao quebra', parseSubtitles('nada aqui').length, 0);
check('vazio', parseSubtitles('').length, 0);

// --- 4. Busca da cue ativa ---------------------------------------------------
check('cueAt: dentro', cueAt(a, 2).text, 'Primeira linha\nSegunda linha');
check('cueAt: no buraco', cueAt(a, 3.7), null);
check('cueAt: inicio inclusivo', cueAt(a, 1).text, 'Primeira linha\nSegunda linha');
check('cueAt: fim exclusivo', cueAt(a, 3.5), null);
check('cueAt: antes de tudo', cueAt(a, 0), null);
check('cueAt: depois de tudo', cueAt(a, 99), null);

// Busca binaria contra varredura linear, no arquivo real.
const linear = (cues, t) => cues.find(c => t >= c.start && t < c.end) ?? null;
const divergentes = [];
for (let t = 0; t < 4000; t += 0.25) {
  const x = cueAt(b, t);
  const y = linear(b, t);
  if ((x?.start ?? -1) !== (y?.start ?? -1)) divergentes.push(t);
}
check('busca binaria == varredura linear (16 mil amostras)', divergentes.length, 0);

console.log(falhas === 0 ? '\nTODOS OS TESTES PASSARAM' : `\n${falhas} FALHA(S)`);
process.exit(falhas === 0 ? 0 : 1);
