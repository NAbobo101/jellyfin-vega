/**
 * Deixa uma tela ficar com o Voltar antes da pilha de navegacao.
 *
 * O App registra UM handler de Voltar so (ver App.tsx: mais de um fazia um toque
 * desempilhar varias telas). Uma tela com um modo proprio - a previa em tela
 * cheia de Configuracoes - registra aqui uma funcao que devolve `true` quando
 * consumiu o toque; o handler do App pergunta a ela antes de desempilhar.
 */
type Interceptor = () => boolean;

let interceptor: Interceptor | null = null;

/** Registra e devolve a funcao que desfaz o registro. */
export const setBackInterceptor = (fn: Interceptor) => {
  interceptor = fn;
  return () => {
    if (interceptor === fn) interceptor = null;
  };
};

export const runBackInterceptor = () => interceptor?.() ?? false;
