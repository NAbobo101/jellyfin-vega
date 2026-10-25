/**
 * Barramento do tempo de reproducao.
 *
 * Existe para a legenda poder acompanhar o `currentTime` sem passar pelo estado
 * da tela do player: o nativo emite `timeupdate` ~4x por segundo, e alimentar
 * isso num `useState` da tela re-renderiza tudo nessa frequencia. Quem precisa
 * do tempo assina aqui.
 */
type Listener = (seconds: number) => void;

const listeners = new Set<Listener>();
/** Ultimo tempo publicado: quem assina recebe na hora (ex.: sincronia mudada com o video pausado). */
let last = 0;

export const publishTime = (seconds: number) => {
  last = seconds;
  for (const listener of listeners) {
    try {
      listener(seconds);
    } catch {
      // Um assinante quebrado nao pode derrubar a reproducao.
    }
  }
};

export const subscribeTime = (listener: Listener) => {
  listeners.add(listener);
  try {
    listener(last);
  } catch {
    // idem
  }
  return () => {
    listeners.delete(listener);
  };
};
