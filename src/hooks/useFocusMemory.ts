import { useCallback, useRef } from 'react';
import { FocusManager } from '@amazon-devices/react-native-kepler';
import { useFocusEffect } from '@amazon-devices/react-navigation__core';

/**
 * Guarda o elemento focado e o restaura ao voltar para a tela.
 *
 * O `TVFocusGuideView autoFocus` lembra o ultimo filho focado *dentro dele*, mas
 * isso nao sobrevive a navegacao entre telas: ao voltar de uma biblioteca a Home
 * ficava sem nada focado e o controle remoto parava de responder.
 *
 * O foco e amostrado enquanto a tela esta ativa, e nao no momento de sair: ao
 * navegar, o nativo ja limpou o foco e `getFocused()` devolve nada - a primeira
 * versao deste hook guardava o valor uma unica vez e restaurava sempre o mesmo
 * elemento, ignorando para onde o usuario tinha andado depois.
 */
const SAMPLE_MS = 500;
const RESTORE_DELAY_MS = 120;

export const useFocusMemory = () => {
  const lastFocused = useRef<number | null>(null);

  useFocusEffect(
    useCallback(() => {
      // Restaura o ultimo foco conhecido. O atraso e para a tela estar montada
      // e visivel quando o nativo receber o pedido.
      const restore = setTimeout(() => {
        const tag = lastFocused.current;
        if (tag == null) return;
        try {
          FocusManager.focus(tag);
        } catch {
          // Tag expirada (a arvore mudou): o autoFocus do guide assume.
        }
      }, RESTORE_DELAY_MS);

      // Amostra o foco enquanto a tela estiver ativa.
      const watch = setInterval(() => {
        const tag = FocusManager.getFocused?.();
        if (typeof tag === 'number') lastFocused.current = tag;
      }, SAMPLE_MS);

      return () => {
        clearTimeout(restore);
        clearInterval(watch);
      };
    }, []),
  );
};
