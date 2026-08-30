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

export const say = (msg: string) => {
  try {
    void fetch(`${COLLECTOR}?m=${encodeURIComponent(msg)}`).catch(() => {});
  } catch {
    // best-effort: o coletor pode nao estar de pe
  }
  console.log(`[jf] ${msg}`);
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
