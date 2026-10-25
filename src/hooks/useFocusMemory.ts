import { createContext, useCallback, useEffect } from 'react';
import { FocusManager } from '@amazon-devices/react-native-kepler';
import { useFocusEffect } from '@amazon-devices/react-navigation__core';
import { useRoute } from '@amazon-devices/react-navigation__native';

import { say } from '../debug/log';

/**
 * Memoria de foco por tela: ao voltar para uma tela, o foco volta para o
 * elemento de onde se saiu.
 *
 * Historia, toda medida na TV:
 *  - sem isto, ao voltar de uma biblioteca a Home ficava sem nada focado e o
 *    controle parava de responder;
 *  - a versao anterior amostrava `FocusManager.getFocused()` a cada 500 ms e
 *    restaurava a tag. Na pratica, ao voltar nada ficava focado e o PRIMEIRO
 *    aperto do direcional so "achava" o foco de novo - o usuario perdia um
 *    aperto, e o OK seguinte reabria a mesma biblioteca.
 *
 * Agora e deterministico: cada botao/cartao AVISA quando ganha foco
 * (`noteFocus`), dizendo a qual tela pertence pelo contexto `FocusScope` (a key
 * da rota - duas telas de Detalhes empilhadas sao escopos diferentes). Ao voltar,
 * o hook foca de novo aquele componente e confere pelo mesmo aviso, repetindo se
 * o nativo ainda nao tiver aceitado.
 */
export const FocusScope = createContext<string | null>(null);

const lastByScope = new Map<string, unknown>();
let current: unknown = null;

/** Chamado por Focusable e Poster no onFocus, com a ref do Pressable. */
export const noteFocus = (scope: string | null, component: unknown) => {
  if (!component) return;
  current = component;
  if (scope) lastByScope.set(scope, component);
};

const RESTORE_DELAY_MS = 120;
const RESTORE_RETRY_MS = 150;
const RESTORE_ATTEMPTS = 5;

/** Retorna o escopo da tela, para o `<FocusScope.Provider value={...}>`. */
export const useFocusMemory = (label = 'tela') => {
  const scope = useRoute().key;

  useFocusEffect(
    useCallback(() => {
      // Captura o alvo AGORA, antes de qualquer foco novo desta volta sobrescreve-lo.
      const target = lastByScope.get(scope);
      // Ao SAIR da tela, esquece quem foi o ultimo focado. Sem isso, voltando de
      // uma tela sem nada focavel (biblioteca vazia - medido na TV), o "ultimo
      // focado" ainda era o cartao daqui, a conferencia dava sucesso e o foco
      // nativo, perdido, nunca era restaurado.
      const forget = () => {
        current = null;
      };
      if (!target) return forget;

      say(`foco: ${label} restaurando`);
      const timers: ReturnType<typeof setTimeout>[] = [];
      const attempt = (n: number) => {
        if (current === target) {
          if (n > 1) say(`foco: ${label} restaurado (tentativa ${n - 1})`);
          return;
        }
        if (n > RESTORE_ATTEMPTS) {
          say(`foco: ${label} nao restaurou`);
          return;
        }
        try {
          FocusManager.focus(target as any);
        } catch (err: any) {
          say(`foco: ${label} focus() falhou: ${err?.message ?? err}`);
        }
        timers.push(setTimeout(() => attempt(n + 1), RESTORE_RETRY_MS));
      };
      timers.push(setTimeout(() => attempt(1), RESTORE_DELAY_MS));

      return () => {
        timers.forEach(clearTimeout);
        forget();
      };
    }, [scope, label]),
  );

  // Tela desmontada (saiu da pilha): a lembranca dela vai embora junto. Cada
  // Detalhes aberto e uma rota nova, com escopo novo, e a referencia guardada ao
  // botao focado da tela fechada nunca era solta. Medido na TV com coleta completa
  // antes de cada leitura, 40 aberturas de Detalhes: sem esta limpeza o heap vivo
  // cresceu 0,6 MB; com ela, 0,4 MB (~5 KB por tela fechada a menos).
  useEffect(
    () => () => {
      lastByScope.delete(scope);
    },
    [scope],
  );

  return scope;
};
