// '@amazon-devices/react-native-kepler' no simulador.
import React, { useEffect, useRef } from 'react';
import { View, TextInput as SimTextInput } from 'react-native';

export const TextInput = SimTextInput;

/** Sem o motor de foco do Vega: e so um View (a navegacao espacial do navegador cuida do resto). */
export const TVFocusGuideView = ({
  autoFocus: _a,
  trapFocusUp: _u,
  trapFocusDown: _d,
  trapFocusLeft: _l,
  trapFocusRight: _r,
  destinations: _dest,
  ...rest
}: any) => <View {...rest} />;

// FocusManager do Vega trabalha com "tags" numericas de view. Aqui, um numero
// por elemento DOM, para o useFocusMemory guardar e restaurar o foco como na TV.
const tagOf = new WeakMap<Element, number>();
const elOf = new Map<number, WeakRef<HTMLElement>>();
let nextTag = 1;

export const FocusManager = {
  focus: (tag: number) => {
    const el = elOf.get(tag)?.deref();
    if (el?.isConnected && el.getClientRects().length > 0) el.focus({ preventScroll: true });
  },
  getFocused: () => {
    const el = document.activeElement as HTMLElement | null;
    if (!el || el === document.body) return null;
    let tag = tagOf.get(el);
    if (!tag) {
      tag = nextTag++;
      tagOf.set(el, tag);
      elOf.set(tag, new WeakRef(el));
    }
    return tag;
  },
};

export type HWEvent = { eventType: string; eventKeyAction: number };

/** Teclado do computador -> nomes de tecla MEDIDOS no controle do Fire TV. */
const KEYMAP: Record<string, string> = {
  ArrowUp: 'up',
  ArrowDown: 'down',
  ArrowLeft: 'left',
  ArrowRight: 'right',
  Enter: 'kpenter',
  Escape: 'back',
  Backspace: 'back',
  ' ': 'play',
  f: 'forward',
  r: 'rewind',
};

export const tvKeyName = (key: string) => KEYMAP[key];

export const useTVEventHandler = (cb: (evt: HWEvent) => void) => {
  const ref = useRef(cb);
  ref.current = cb;
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      const name = KEYMAP[e.key];
      if (name) ref.current({ eventType: name, eventKeyAction: 0 });
    };
    const up = (e: KeyboardEvent) => {
      const name = KEYMAP[e.key];
      if (name) ref.current({ eventType: name, eventKeyAction: 1 });
    };
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    return () => {
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
    };
  }, []);
};

// --- Voltar: um registro global, disparado por Esc/Backspace (ver main.tsx) ---
type BackListener = () => boolean;
const backListeners = new Set<BackListener>();

export const dispatchBack = () => {
  for (const l of Array.from(backListeners).reverse()) {
    if (l()) return true;
  }
  return false;
};

const backHandler = {
  addEventListener: (_type: string, cb: BackListener) => {
    backListeners.add(cb);
    return { remove: () => backListeners.delete(cb) };
  },
};
export const useKeplerBackHandler = () => backHandler;

const appState = { addAppStateListener: () => ({ remove() {} }) };
export const useKeplerAppStateManager = () => appState;
