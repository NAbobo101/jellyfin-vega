// Testes das decisoes sobre trechos (pular introducao, proximo episodio),
// rodados em Node dentro do conteiner.
//
// Os casos vem de itens medidos no servidor do Joao: Succession T4E2 (Intro e
// Outro), The Boys (so Outro, Recap em 0:00 na T2), Ruptura T2E3 (sem Outro) e
// o catalogo (sem trecho nenhum e sem duracao nos metadados).
//
// Uso: npm run test:node
const os = require('os');
const path = require('path');
const { execSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const OUT = path.join(os.tmpdir(), 'segments-test');

execSync(
  `npx tsc src/player/segments.ts --outDir ${OUT} --module commonjs --target es2020`,
  { cwd: ROOT, stdio: 'inherit' },
);
const S = require(path.join(OUT, 'segments.js'));

let falhas = 0;
const check = (nome, real, esperado) => {
  const ok = JSON.stringify(real) === JSON.stringify(esperado);
  if (!ok) falhas++;
  console.log(`${ok ? 'ok  ' : 'FALHA'}  ${nome}`);
  if (!ok) console.log(`        esperado: ${JSON.stringify(esperado)}\n        obtido:   ${JSON.stringify(real)}`);
};
const T = s => Math.round(s * 1e7);

// --- 1. resposta do servidor -> trechos --------------------------------------
// Succession T4E2: Intro 2:44-4:12, Outro 52:49-53:15 (fora de ordem de proposito).
const succ = S.toSegments([
  { Id: 'o', Type: 'Outro', StartTicks: T(3169), EndTicks: T(3195) },
  { Id: 'i', Type: 'Intro', StartTicks: T(164), EndTicks: T(252) },
  { Id: 'c', Type: 'Commercial', StartTicks: T(10), EndTicks: T(20) },
  { Id: 'z', Type: 'Intro', StartTicks: T(5), EndTicks: T(5) },
]);
check('ordena, descarta tipo desconhecido e trecho vazio', succ.map(s => s.id), ['i', 'o']);
check('ticks viram segundos', [succ[0].start, succ[0].end], [164, 252]);
check('lista vazia (catalogo)', S.toSegments([]), []);

// --- 2. botao de pular: [inicio, fim - 1 s) ----------------------------------
check('antes da Intro: nada', S.skippableAt(succ, 163.9), null);
check('no inicio da Intro: botao', S.skippableAt(succ, 164)?.id, 'i');
check('no meio da Intro: botao', S.skippableAt(succ, 200)?.id, 'i');
check('no ultimo segundo: some', S.skippableAt(succ, 251.2), null);
check('Outro de episodio nao vira botao', S.skippableAt(succ, 3170), null);
check('Outro de filme vira botao quando pedido', S.skippableAt(succ, 3170, ['Outro'])?.id, 'o');
const curto = S.toSegments([{ Id: 'r', Type: 'Recap', StartTicks: T(10), EndTicks: T(10.8) }]);
check('trecho menor que 1 s nunca mostra botao', [10, 10.5].map(p => S.skippableAt(curto, p)), [null, null]);
// The Boys T2: Recap em 0:00 colado numa Intro.
const boys = S.toSegments([
  { Id: 'r', Type: 'Recap', StartTicks: 0, EndTicks: T(35) },
  { Id: 'i', Type: 'Intro', StartTicks: T(35), EndTicks: T(90) },
  { Id: 'o', Type: 'Outro', StartTicks: T(3577), EndTicks: T(3593) },
]);
check('Recap em 0:00 mostra botao ja na abertura', S.skippableAt(boys, 0)?.id, 'r');
check('pular o Recap cai no inicio da Intro', S.skippableAt(boys, 35)?.id, 'i');

// --- 3. gatilho do proximo episodio -------------------------------------------
check('com Outro: inicio do Outro', S.nextTriggerAt(succ, 3362), 3169);
const ruptura = S.toSegments([{ Id: 'i', Type: 'Intro', StartTicks: T(60), EndTicks: T(150) }]);
check('sem Outro: 30 s antes do fim', S.nextTriggerAt(ruptura, 3230), 3200);
check('sem trecho e sem duracao (catalogo antes do PlaybackInfo): nada', S.nextTriggerAt([], 0), null);
check('duracao invalida: nada', S.nextTriggerAt([], NaN), null);
check('video curto demais: nada', S.nextTriggerAt([], 50), null);

// --- 4. rotulos ---------------------------------------------------------------
check('SxxEyy', S.episodeTag(4, 3), 'S04E03');
check('so episodio', S.episodeTag(null, 12), 'E12');
check('sem numeracao', S.episodeTag(null, null), null);
check('rotulos de pular', ['Intro', 'Recap', 'Preview'].map(k => S.SKIP_LABEL[k]), ['Pular introdução', 'Pular resumo', 'Pular prévia']);
check('log', S.describeSegments(succ), 'Intro 164.0-252.0, Outro 3169.0-3195.0');
check('log vazio', S.describeSegments([]), 'nenhum');

// --- 5. "Ainda esta assistindo?" ----------------------------------------------
// Episodio 1 aberto pelo usuario (autoRun 0); 2, 3 e 4 entram por autoplay sem
// tecla nenhuma; antes do 5o (o 4o autoplay) pergunta.
let run = 0;
const perguntas = [];
for (let ep = 1; ep <= 4; ep++) {
  perguntas.push(S.shouldAskStillWatching(run, false));
  run = S.nextAutoRun(run, false);
}
check('pergunta so antes do 4o autoplay seguido', perguntas, [false, false, false, true]);
check('uma tecla no episodio zera a conta', [S.shouldAskStillWatching(3, true), S.nextAutoRun(3, true)], [false, 1]);

console.log(falhas ? `\n${falhas} FALHA(S)` : '\ntodos ok');
process.exit(falhas ? 1 : 0);
