import AsyncStorage from '@react-native-async-storage/async-storage';
import { create } from 'zustand';

/**
 * O que fazer em cada trecho marcado do video (introducao, resumo, previa):
 * escolhido em Configuracoes, usado pelo player. Persistido no aparelho.
 *
 * O padrao e perguntar: pular sozinho sem o usuario ter pedido surpreende quem
 * gosta da abertura - e o botao custa so um OK.
 */
export type SkipMode = 'ask' | 'auto' | 'none';
export type SkipKey = 'intro' | 'recap' | 'preview';
export type PlaybackPrefs = Record<SkipKey, SkipMode>;

export const SKIP_MODES: { value: SkipMode; label: string }[] = [
  { value: 'ask', label: 'Perguntar' },
  { value: 'auto', label: 'Pular automaticamente' },
  { value: 'none', label: 'Não fazer nada' },
];

/** Linhas de Configuracoes, na ordem em que aparecem. */
export const SKIP_SETTINGS: { key: SkipKey; label: string }[] = [
  { key: 'intro', label: 'Introdução' },
  { key: 'recap', label: 'Resumo' },
  { key: 'preview', label: 'Prévia' },
];

export const DEFAULT_PLAYBACK_PREFS: PlaybackPrefs = { intro: 'ask', recap: 'ask', preview: 'ask' };

/** Tipo do segmento no servidor -> chave da preferencia. */
export const skipKeyOf = (kind: string): SkipKey | null =>
  kind === 'Intro' ? 'intro' : kind === 'Recap' ? 'recap' : kind === 'Preview' ? 'preview' : null;

const KEY = 'jf:playbackPrefs';

export const skipModeIndex = (mode: SkipMode) => {
  const i = SKIP_MODES.findIndex(m => m.value === mode);
  return i >= 0 ? i : 0;
};

type Store = PlaybackPrefs & {
  hydrate: () => Promise<void>;
  /** Anda `delta` opcoes. `wrap`: do fim volta ao comeco (o OK); sem wrap, para no limite (← →). */
  step: (key: SkipKey, delta: number, wrap?: boolean) => void;
};

export const usePlaybackPrefs = create<Store>((set, get) => ({
  ...DEFAULT_PLAYBACK_PREFS,

  hydrate: async () => {
    try {
      const saved = JSON.parse((await AsyncStorage.getItem(KEY)) ?? '{}');
      const next = { ...DEFAULT_PLAYBACK_PREFS };
      for (const { key } of SKIP_SETTINGS) {
        if (SKIP_MODES.some(m => m.value === saved[key])) next[key] = saved[key];
      }
      set(next);
    } catch {
      // Sem preferencias salvas (ou ilegiveis): fica o padrao.
    }
  },

  step: (key, delta, wrap = false) => {
    const from = skipModeIndex(get()[key]);
    let to = from + delta;
    if (wrap) to = (to + SKIP_MODES.length) % SKIP_MODES.length;
    else to = Math.max(0, Math.min(SKIP_MODES.length - 1, to));
    if (to === from) return;
    set({ [key]: SKIP_MODES[to].value } as Partial<PlaybackPrefs>);
    const { intro, recap, preview } = get();
    void AsyncStorage.setItem(KEY, JSON.stringify({ intro, recap, preview })).catch(() => {});
  },
}));
