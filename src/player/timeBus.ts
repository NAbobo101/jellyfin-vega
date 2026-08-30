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

export const publishTime = (seconds: number) => {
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
  return () => {
    listeners.delete(listener);
  };
};
