import { useEffect, useRef, useState } from 'react';
import type { BaseItemDto } from '@jellyfin/sdk/lib/generated-client/models';

type Listener = (item: BaseItemDto) => void;

/**
 * Canal do "item focado" de uma tela.
 *
 * O destaque da Home (e a sinopse do episodio nos Detalhes) muda a cada passo
 * do direcional. Se isso fosse estado da tela, cada passo re-renderizaria todas
 * as linhas; aqui so o componente inscrito re-renderiza. Mesma ideia do
 * player/timeBus.ts.
 */
export const createFocusBus = () => {
  const listeners = new Set<Listener>();
  return {
    publish: (item: BaseItemDto) => listeners.forEach(l => l(item)),
    subscribe: (l: Listener) => {
      listeners.add(l);
      return () => {
        listeners.delete(l);
      };
    },
  };
};

export type FocusBus = ReturnType<typeof createFocusBus>;

/**
 * Item focado, so depois que o foco assenta por `delayMs`. Varrer uma linha no
 * direcional nao pode disparar um download de backdrop por cartao.
 */
export const useSettledItem = (bus: FocusBus, delayMs: number, fallback?: BaseItemDto) => {
  const [item, setItem] = useState<BaseItemDto | undefined>(fallback);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    const unsubscribe = bus.subscribe(next => {
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => setItem(next), delayMs);
    });
    return () => {
      unsubscribe();
      if (timer.current) clearTimeout(timer.current);
    };
  }, [bus, delayMs]);

  return item ?? fallback;
};
