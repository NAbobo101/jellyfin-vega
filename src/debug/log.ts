// Canal de log do desenvolvimento.
//
// console.log nao chega ao `vega device start-log-stream`, e em build Release um
// erro de JS vira SIGABRT mudo. O que funciona e reportar por HTTP para um coletor
// rodando no container, alcancavel pelo aparelho via port forwarding reverso:
//
//   vega device start-port-forwarding -p 8099 -f false
//
// Manter ate o fim do projeto; e a unica janela para dentro do aparelho.

const COLLECTOR = 'http://127.0.0.1:8099/';

/**
 * Em uso normal nao ha coletor, e cada say() virava um pedido HTTP que falha - um
 * a cada 10 s so com o player aberto. Depois de uma falha, o envio para por este
 * tempo: sem coletor sobra um pedido a cada 15 s; com o coletor de pe nada muda.
 */
const COLLECTOR_RETRY_MS = 15_000;
let collectorPausedUntil = 0;

export const say = (msg: string) => {
  console.log(`[jf] ${msg}`);
  if (Date.now() < collectorPausedUntil) return;
  try {
    void fetch(`${COLLECTOR}?m=${encodeURIComponent(msg)}`).catch(() => {
      collectorPausedUntil = Date.now() + COLLECTOR_RETRY_MS;
    });
  } catch {
    // best-effort: o coletor pode nao estar de pe
  }
};

/**
 * Heap de JavaScript do Hermes - a unica medida de memoria que se le de dentro do
 * app: o shell do aparelho (vda / run-cmd) roda isolado e nao enxerga o processo.
 * Nao inclui texturas de imagem nem o decoder; serve para ver vazamento de JS
 * (heap que so cresce entre aberturas da mesma tela).
 */
export const sayMem = (tag: string) => {
  try {
    const s = (globalThis as any).HermesInternal?.getInstrumentedStats?.();
    if (!s) return;
    const mb = (bytes: number) => (bytes / 1048576).toFixed(1);
    say(`mem ${tag}: heap=${mb(s.js_heapSize)}MB vivo=${mb(s.js_allocatedBytes)}MB gcs=${s.js_numGCs}`);
  } catch {
    // sem Hermes (simulador no navegador): sem medida
  }
};

/** Faz toda excecao nao tratada aparecer no coletor em vez de matar o app em silencio. */
export const installGlobalErrorReporter = () => {
  try {
    const g = globalThis as any;
    if (!g.ErrorUtils?.setGlobalHandler) return;
    const previous = g.ErrorUtils.getGlobalHandler?.();
    g.ErrorUtils.setGlobalHandler((err: any, fatal: boolean) => {
      say(
        `GLOBAL ${fatal ? 'FATAL' : 'ERRO'}: ${err?.message ?? err} | ${String(
          err?.stack,
        ).slice(0, 400)}`,
      );
      previous?.(err, fatal);
    });
  } catch {
    // se nem isso der, seguimos sem reporter
  }
};
