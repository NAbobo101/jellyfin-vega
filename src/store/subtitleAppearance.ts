import AsyncStorage from '@react-native-async-storage/async-storage';
import { create } from 'zustand';

/**
 * Aparencia das legendas: escolhida em Configuracoes, usada pelo player e pela
 * previa. Persistida no aparelho.
 *
 * Guarda os VALORES (dp, cor, opacidade), nao a posicao na lista de opcoes:
 * reordenar ou acrescentar opcoes nao muda o que o usuario ja escolheu. Valor
 * salvo que nao exista mais na lista volta ao padrao.
 */
export type SubtitleAppearance = {
  /** Tamanho da fonte em dp (a tela tem 960 dp de largura). */
  size: number;
  color: string;
  /** Opacidade da caixa preta atras do texto; 0 = sem caixa. */
  background: number;
  /** Sombra no texto: o que mantem a legenda legivel sem caixa. */
  shadow: boolean;
  bold: boolean;
  /** Distancia da base da tela, em dp. */
  bottom: number;
};

export type SettingKey = keyof SubtitleAppearance;
type Option = { value: SubtitleAppearance[SettingKey]; label: string; swatch?: string };
export type SettingDef = { key: SettingKey; label: string; options: Option[] };

const NO_YES: Option[] = [
  { value: false, label: 'Não' },
  { value: true, label: 'Sim' },
];

/** Linhas da tela de Configuracoes, na ordem em que aparecem. */
export const SUBTITLE_SETTINGS: SettingDef[] = [
  {
    key: 'size',
    label: 'Tamanho',
    // Degraus de 6 dp, do menor ao maior.
    options: [
      { value: 18, label: 'Muito pequeno' },
      { value: 24, label: 'Pequeno' },
      { value: 30, label: 'Normal' },
      { value: 36, label: 'Grande' },
      { value: 42, label: 'Muito grande' },
    ],
  },
  {
    key: 'color',
    label: 'Cor',
    options: [
      { value: '#ffffff', label: 'Branco', swatch: '#ffffff' },
      { value: '#ffe14d', label: 'Amarelo', swatch: '#ffe14d' },
      { value: '#4de1ff', label: 'Ciano', swatch: '#4de1ff' },
      { value: '#6ef28a', label: 'Verde', swatch: '#6ef28a' },
    ],
  },
  {
    key: 'background',
    label: 'Fundo',
    options: [
      { value: 0, label: 'Nenhum' },
      { value: 0.35, label: 'Leve' },
      { value: 0.6, label: 'Médio' },
      { value: 0.85, label: 'Forte' },
    ],
  },
  { key: 'shadow', label: 'Sombra no texto', options: NO_YES },
  { key: 'bold', label: 'Negrito', options: NO_YES },
  {
    key: 'bottom',
    label: 'Posição',
    options: [
      { value: 40, label: 'Baixa' },
      { value: 90, label: 'Média' },
      { value: 150, label: 'Alta' },
    ],
  },
];

/** O visual de antes desta tela existir: quem nao mexer nao ve diferenca. */
export const DEFAULT_APPEARANCE: SubtitleAppearance = {
  size: 30,
  color: '#ffffff',
  background: 0.6,
  shadow: false,
  bold: false,
  bottom: 90,
};

const KEY = 'jf:subtitleAppearance';

const optionsOf = (key: SettingKey) => SUBTITLE_SETTINGS.find(s => s.key === key)!.options;

/** Posicao do valor atual na lista (o padrao, se o salvo nao existir mais). */
export const optionIndex = (key: SettingKey, value: unknown) => {
  const options = optionsOf(key);
  const i = options.findIndex(o => o.value === value);
  return i >= 0 ? i : options.findIndex(o => o.value === DEFAULT_APPEARANCE[key]);
};

type Store = SubtitleAppearance & {
  hydrate: () => Promise<void>;
  /** Anda `delta` opcoes. `wrap`: do fim volta ao comeco (o OK); sem wrap, para no limite (← →). */
  step: (key: SettingKey, delta: number, wrap?: boolean) => void;
  reset: () => void;
};

const pick = (s: SubtitleAppearance): SubtitleAppearance => ({
  size: s.size,
  color: s.color,
  background: s.background,
  shadow: s.shadow,
  bold: s.bold,
  bottom: s.bottom,
});

const persist = (s: SubtitleAppearance) =>
  void AsyncStorage.setItem(KEY, JSON.stringify(pick(s))).catch(() => {});

export const useSubtitleAppearance = create<Store>((set, get) => ({
  ...DEFAULT_APPEARANCE,

  hydrate: async () => {
    try {
      const saved = JSON.parse((await AsyncStorage.getItem(KEY)) ?? '{}');
      const next = { ...DEFAULT_APPEARANCE };
      for (const { key, options } of SUBTITLE_SETTINGS) {
        if (options.some(o => o.value === saved[key])) (next as any)[key] = saved[key];
      }
      set(next);
    } catch {
      // Sem preferencias salvas (ou ilegiveis): fica o padrao.
    }
  },

  step: (key, delta, wrap = false) => {
    const options = optionsOf(key);
    const from = optionIndex(key, get()[key]);
    let to = from + delta;
    if (wrap) to = (to + options.length) % options.length;
    else to = Math.max(0, Math.min(options.length - 1, to));
    if (to === from) return;
    set({ [key]: options[to].value } as Partial<SubtitleAppearance>);
    persist(get());
  },

  reset: () => {
    set(DEFAULT_APPEARANCE);
    persist(DEFAULT_APPEARANCE);
  },
}));
