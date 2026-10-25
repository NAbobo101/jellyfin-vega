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
let lagMonitorStarted = false;
let ignoreNextLag = false;

export const say = (msg: string) => {
  console.log(`[jf] ${msg}`);
  if (Date.now() < collectorPausedUntil) return;
  try {
    void fetch(`${COLLECTOR}?m=${encodeURIComponent(msg)}`)
      .then(() => {
        // Coletor de pe = desenvolvimento: so entao vale medir atraso de JS.
        if (!lagMonitorStarted) startLagMonitor();
      })
      .catch(() => {
        collectorPausedUntil = Date.now() + COLLECTOR_RETRY_MS;
      });
  } catch {
    // best-effort: o coletor pode nao estar de pe
  }
};

/**
 * Mede quanto a thread de JS fica travada: um timer de 250 ms anota o proprio
 * atraso, e a cada 10 s o pior atraso vai ao log (so se passar de 150 ms). Num
 * Stick HD e esta a medida de "pesado" que importa - o direcional atrasa quando a
 * thread de JS esta ocupada renderizando.
 *
 * So liga quando o coletor responde (desenvolvimento e testes); em uso normal
 * nunca e iniciado e nao custa nada.
 */
const LAG_TICK_MS = 250;
const LAG_WINDOW_MS = 10_000;
const LAG_REPORT_MS = 150;
const LAG_SPIKE_MS = 400;

const startLagMonitor = () => {
  lagMonitorStarted = true;
  let expected = Date.now() + LAG_TICK_MS;
  let windowStart = Date.now();
  let maxLag = 0;
  // Tempo acumulado de coleta de lixo do Hermes: separa travamento do app de pausa do GC.
  const gcSeconds = () => {
    try {
      return Number((globalThis as any).HermesInternal?.getInstrumentedStats?.()?.js_gcTime ?? 0);
    } catch {
      return 0;
    }
  };
  let lastGc = gcSeconds();
  setInterval(() => {
    const now = Date.now();
    const lag = now - expected;
    expected = now + LAG_TICK_MS;
    const gcNow = gcSeconds();
    const gcMs = Math.round((gcNow - lastGc) * 1000);
    lastGc = gcNow;
    if (ignoreNextLag) {
      ignoreNextLag = false;
      return;
    }
    maxLag = Math.max(maxLag, lag);
    // Travamento grande vai na hora, para cruzar com o que o app fazia.
    if (lag >= LAG_SPIKE_MS) say(`jank: pico de ${lag} ms (coleta de lixo: ${gcMs} ms)`);
    if (now - windowStart >= LAG_WINDOW_MS) {
      if (maxLag >= LAG_REPORT_MS) say(`jank: thread de JS travou ${maxLag} ms (pior dos ultimos 10 s)`);
      maxLag = 0;
      windowStart = now;
    }
  }, LAG_TICK_MS);
};

/**
 * Heap de JavaScript do Hermes - a unica medida de memoria que se le de dentro do
 * app: o shell do aparelho (vda / run-cmd) roda isolado e nao enxerga o processo.
 * Nao inclui texturas de imagem nem o decoder; serve para ver vazamento de JS
 * (heap que so cresce entre aberturas da mesma tela).
 */
export const sayMem = (tag: string) => {
  try {
    // So no desenvolvimento (coletor de pe): forca uma coleta completa antes de
    // medir. O Hermes daqui e Hades incremental e recolhe a geracao velha
    // preguicosamente - sem isto, "vivo" misturava lixo com memoria retida e
    // parecia vazamento. Em uso normal nunca roda (a pausa da coleta custa caro).
    const forceGc = (globalThis as any).gc;
    if (lagMonitorStarted && typeof forceGc === 'function') {
      forceGc();
      // A pausa e nossa, nao do app: o monitor de atraso nao conta este tique.
      ignoreNextLag = true;
    }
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
