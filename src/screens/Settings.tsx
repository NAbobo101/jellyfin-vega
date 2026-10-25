import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Animated,
  Image,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from 'react-native';
import {
  TVFocusGuideView,
  useTVEventHandler,
  type HWEvent,
} from '@amazon-devices/react-native-kepler';
import { useQuery } from '@tanstack/react-query';

import { backdropUrl } from '../api/images';
import { fetchNextUp, fetchResume } from '../api/library';
import { icons, type IconName } from '../assets';
import { say, sayMem } from '../debug/log';
import { setBackInterceptor } from '../hooks/backInterceptor';
import { useFocusScale } from '../hooks/useFocusScale';
import { SubtitleText } from '../player/SubtitleOverlay';
import {
  SKIP_MODES,
  SKIP_SETTINGS,
  skipModeIndex,
  usePlaybackPrefs,
  type SkipKey,
} from '../store/playbackPrefs';
import { useSession } from '../store/session';
import {
  SUBTITLE_SETTINGS,
  optionIndex,
  useSubtitleAppearance,
  type SettingKey,
} from '../store/subtitleAppearance';
import { colors, font, radius, spacing } from '../theme';

const EVENT_KEY_DOWN = 0;
const LIST_WIDTH = 340;
const LIST_GAP = spacing.lg;
const SAMPLE = 'Você ouviu esse barulho lá fora?\nFique aqui. Eu vou ver o que é.';
/** "Pular automaticamente" nao cabe na caixa de valor das linhas de legenda. */
const SKIP_VALUE_WIDTH = 168;

type Focused = { kind: 'subtitle'; key: SettingKey } | { kind: 'skip'; key: SkipKey };

/** Endereco privado (LAN) ou o proprio aparelho: o resto e acesso remoto. */
const isLocalAddress = (url: string) =>
  /^https?:\/\/(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|[^/:]+\.local(?=[:/]|$))/i.test(url);

/**
 * Configuracoes > Legendas: tamanho, cor, fundo, sombra, negrito e posicao, com
 * previa que muda na hora.
 *
 * Feita para o controle: cada linha e um seletor - ← → trocam o valor (param no
 * limite), OK avanca e da a volta. A coluna e unica e nada fica ao lado das
 * linhas, entao ← → nunca tiram o foco do lugar.
 *
 * A previa e a tela da TV em miniatura: o mesmo componente da legenda do player,
 * na mesma posicao, com tudo multiplicado pela escala. "Ver em tela cheia" mostra
 * o tamanho real, que e o que se julga a 3 m de distancia.
 */
export const Settings = () => {
  const { width, height } = useWindowDimensions();
  const userId = useSession(s => s.userId)!;
  // O endereco e o que foi gravado em ServerSetup - o app nunca troca sozinho.
  const serverUrl = useSession(s => s.serverUrl) ?? '';
  const look = useSubtitleAppearance();
  const skips = usePlaybackPrefs();

  // Cena da previa: o backdrop de algo que o usuario esta vendo. A Home acabou de
  // buscar essas listas, entao vem do cache.
  const resume = useQuery({ queryKey: ['resume', userId], queryFn: () => fetchResume(userId) });
  const nextUp = useQuery({ queryKey: ['nextUp', userId], queryFn: () => fetchNextUp(userId) });
  const scene = [...(resume.data ?? []), ...(nextUp.data ?? [])].map(backdropUrl).find(Boolean);

  // Linha focada, para as setas saberem o que mudar. Em ref: o useTVEventHandler
  // registra a callback uma vez so e nao ve estado novo.
  const focusedRef = useRef<Focused | null>(null);
  const [fullscreen, setFullscreen] = useState(false);
  const fullscreenRef = useRef(false);
  // Quem recebe o foco quando a lista aparece: a primeira linha ao entrar, "Ver em
  // tela cheia" ao voltar dela.
  const [preferred, setPreferred] = useState<string>('intro');

  useEffect(() => {
    say('tela Settings');
    sayMem('Settings');
  }, []);

  const change = useCallback((key: SettingKey, delta: number, wrap = false) => {
    const before = useSubtitleAppearance.getState()[key];
    useSubtitleAppearance.getState().step(key, delta, wrap);
    const after = useSubtitleAppearance.getState()[key];
    // No limite da lista a seta nao muda nada; nao poluir o log com isso.
    if (after !== before) say(`config: legenda ${key} = ${String(after)}`);
  }, []);

  const changeSkip = useCallback((key: SkipKey, delta: number, wrap = false) => {
    const before = usePlaybackPrefs.getState()[key];
    usePlaybackPrefs.getState().step(key, delta, wrap);
    const after = usePlaybackPrefs.getState()[key];
    if (after !== before) say(`config: pular ${key} = ${after}`);
  }, []);

  const openFullscreen = useCallback(() => {
    fullscreenRef.current = true;
    focusedRef.current = null;
    setFullscreen(true);
    say('config: previa em tela cheia');
  }, []);

  const closeFullscreen = useCallback(() => {
    fullscreenRef.current = false;
    setPreferred('fullscreen');
    setFullscreen(false);
  }, []);

  // Voltar na tela cheia fecha a previa; nao sai de Configuracoes.
  useEffect(
    () =>
      setBackInterceptor(() => {
        if (!fullscreenRef.current) return false;
        closeFullscreen();
        return true;
      }),
    [closeFullscreen],
  );

  useTVEventHandler((evt: HWEvent) => {
    if (!evt || evt.eventKeyAction !== EVENT_KEY_DOWN) return;
    const delta = evt.eventType === 'left' ? -1 : evt.eventType === 'right' ? 1 : 0;
    if (!delta) return;
    // Em tela cheia as setas mudam o tamanho: e o que so se julga no tamanho real.
    if (fullscreenRef.current) {
      change('size', delta);
      return;
    }
    const focused = focusedRef.current;
    if (focused?.kind === 'skip') changeSkip(focused.key, delta);
    else if (focused) change(focused.key, delta);
  });

  const reset = useCallback(() => {
    useSubtitleAppearance.getState().reset();
    say('config: legenda restaurada ao padrao');
  }, []);

  if (fullscreen) {
    const size = SUBTITLE_SETTINGS[0].options[optionIndex('size', look.size)].label;
    return (
      <Pressable
        role="button"
        hasTVPreferredFocus
        onPress={closeFullscreen}
        style={[styles.fullscreen, { width, height }]}
      >
        <Scene uri={scene} />
        <SubtitleText text={SAMPLE} look={look} />
        <View style={styles.fullHint} pointerEvents="none">
          <Text style={styles.fullHintTitle}>Tamanho real · {size}</Text>
          <Text style={styles.fullHintText}>←  →  muda o tamanho  ·  OK ou Voltar retorna</Text>
        </View>
      </Pressable>
    );
  }

  // A miniatura ocupa o que sobra ao lado da lista, na proporcao da tela.
  const previewWidth = width - spacing.xl * 2 - LIST_WIDTH - LIST_GAP;
  const scale = previewWidth / width;

  return (
    <View style={styles.screen}>
      <View style={styles.kickerRow}>
        <Image source={icons.settings} style={styles.kickerIcon} />
        <Text style={styles.kicker}>Configurações</Text>
      </View>
      <Text style={styles.title}>Reprodução e legendas</Text>

      <View style={styles.body}>
        {/* A lista passou da altura da tela: rola acompanhando o foco. "Restaurar
            padrao" continua a ultima linha e so mexe na legenda. */}
        <TVFocusGuideView style={styles.list} trapFocusLeft trapFocusRight>
          <ScrollView showsVerticalScrollIndicator={false}>
            <Text style={styles.section}>Pular trechos</Text>
            {SKIP_SETTINGS.map(def => {
              const i = skipModeIndex(skips[def.key]);
              return (
                <SettingRow
                  key={def.key}
                  label={def.label}
                  value={SKIP_MODES[i].label}
                  valueWidth={SKIP_VALUE_WIDTH}
                  canPrev={i > 0}
                  canNext={i < SKIP_MODES.length - 1}
                  preferred={preferred === def.key}
                  onFocus={() => {
                    focusedRef.current = { kind: 'skip', key: def.key };
                  }}
                  onBlur={() => {
                    if (focusedRef.current?.key === def.key) focusedRef.current = null;
                  }}
                  onPress={() => changeSkip(def.key, 1, true)}
                />
              );
            })}

            <Text style={[styles.section, styles.sectionNext]}>Legendas</Text>
            {SUBTITLE_SETTINGS.map(def => {
              const i = optionIndex(def.key, look[def.key]);
              const option = def.options[i];
              return (
                <SettingRow
                  key={def.key}
                  label={def.label}
                  value={option.label}
                  swatch={option.swatch}
                  canPrev={i > 0}
                  canNext={i < def.options.length - 1}
                  preferred={preferred === def.key}
                  onFocus={() => {
                    focusedRef.current = { kind: 'subtitle', key: def.key };
                  }}
                  onBlur={() => {
                    if (focusedRef.current?.key === def.key) focusedRef.current = null;
                  }}
                  onPress={() => change(def.key, 1, true)}
                />
              );
            })}
            <View style={styles.divider} />
            <SettingRow
              label="Ver em tela cheia"
              icon="fullscreen"
              preferred={preferred === 'fullscreen'}
              onPress={openFullscreen}
            />
            <SettingRow label="Restaurar padrão" icon="replay" onPress={reset} />
          </ScrollView>
        </TVFocusGuideView>

        <View>
          <View style={[styles.frame, { width: previewWidth, height: height * scale }]}>
            <Scene uri={scene} />
            <SubtitleText text={SAMPLE} look={look} scale={scale} />
          </View>
          <Text style={styles.caption}>Prévia em escala da tela · vale para todos os vídeos</Text>
          <Text style={styles.hint}>←  →  muda a opção  ·  OK avança</Text>

          <View style={styles.server}>
            <Text style={styles.serverTitle}>Servidor</Text>
            <Text style={styles.serverUrl} numberOfLines={1}>
              {serverUrl}
            </Text>
            <Text style={styles.hint}>
              {isLocalAddress(serverUrl) ? 'Rede local' : 'Acesso remoto'} · para trocar: Sair →
              Trocar de servidor
            </Text>
          </View>
        </View>
      </View>
    </View>
  );
};

/** Fundo da previa: uma cena de verdade, porque contraste so se julga sobre imagem. */
const Scene = ({ uri }: { uri?: string }) =>
  uri ? (
    <Image source={{ uri }} resizeMode="cover" style={StyleSheet.absoluteFill} />
  ) : (
    <View style={[StyleSheet.absoluteFill, styles.sceneFallback]} />
  );

type RowProps = {
  label: string;
  /** Valor atual; sem ele a linha e uma acao simples. */
  value?: string;
  /** Largura da caixa do valor, para valores longos. */
  valueWidth?: number;
  swatch?: string;
  icon?: IconName;
  canPrev?: boolean;
  canNext?: boolean;
  preferred?: boolean;
  onFocus?: () => void;
  onBlur?: () => void;
  onPress: () => void;
};

const SettingRow = ({
  label,
  value,
  valueWidth,
  swatch,
  icon,
  canPrev,
  canNext,
  preferred,
  onFocus,
  onBlur,
  onPress,
}: RowProps) => {
  const { focused, scale, handleFocus, handleBlur } = useFocusScale(onFocus, 1.03);
  const ink = focused ? colors.onFocus : colors.text;

  return (
    <Pressable
      role="button"
      onPress={onPress}
      onFocus={handleFocus}
      onBlur={() => {
        handleBlur();
        onBlur?.();
      }}
      hasTVPreferredFocus={preferred}
      style={styles.rowOuter}
    >
      <Animated.View style={[styles.row, focused && styles.rowFocused, { transform: [{ scale }] }]}>
        <View style={styles.rowStart}>
          {icon ? <Image source={icons[icon]} style={[styles.rowIcon, { tintColor: ink }]} /> : null}
          <Text style={[styles.rowLabel, { color: ink }]} numberOfLines={1}>
            {label}
          </Text>
        </View>
        {value != null ? (
          <View style={styles.value}>
            {/* As setas so aparecem na linha focada - e onde ← → fazem efeito - e
                apagam no limite da lista. */}
            <Image
              source={icons.chevronLeft}
              style={[styles.chevron, { tintColor: ink, opacity: focused ? (canPrev ? 1 : 0.25) : 0 }]}
            />
            <View style={[styles.valueBox, valueWidth != null && { width: valueWidth }]}>
              {swatch ? <View style={[styles.swatch, { backgroundColor: swatch }]} /> : null}
              <Text
                style={[styles.valueText, { color: focused ? colors.onFocus : colors.textDim }]}
                numberOfLines={1}
              >
                {value}
              </Text>
            </View>
            <Image
              source={icons.chevronRight}
              style={[styles.chevron, { tintColor: ink, opacity: focused ? (canNext ? 1 : 0.25) : 0 }]}
            />
          </View>
        ) : null}
      </Animated.View>
    </Pressable>
  );
};

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: colors.background,
    paddingHorizontal: spacing.xl,
    paddingTop: spacing.lg,
  },
  kickerRow: { flexDirection: 'row', alignItems: 'center' },
  kickerIcon: { width: 14, height: 14, marginRight: spacing.xs, tintColor: colors.textDim },
  kicker: { color: colors.textDim, fontSize: font.small },
  title: {
    color: colors.text,
    fontSize: font.title,
    fontWeight: 'bold',
    marginTop: 2,
    marginBottom: spacing.md,
  },
  // flex 1: a lista ganha a altura que sobra na tela, e e dentro dela que rola.
  body: { flex: 1, flexDirection: 'row', alignItems: 'flex-start' },
  list: { width: LIST_WIDTH, marginRight: LIST_GAP, alignSelf: 'stretch', paddingBottom: spacing.md },
  section: {
    color: colors.textDim,
    fontSize: font.small,
    fontWeight: '600',
    marginBottom: spacing.xs,
    marginLeft: spacing.md,
  },
  sectionNext: { marginTop: spacing.md },
  rowOuter: { marginBottom: 2 },
  row: {
    height: 38,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.md,
    borderRadius: radius.button,
  },
  rowFocused: { backgroundColor: colors.focus },
  rowStart: { flexDirection: 'row', alignItems: 'center', flexShrink: 1 },
  rowIcon: { width: 16, height: 16, marginRight: spacing.sm },
  rowLabel: { fontSize: font.body, fontWeight: '600' },
  value: { flexDirection: 'row', alignItems: 'center' },
  // Largura fixa: as setas nao pulam quando o texto do valor muda de tamanho.
  valueBox: {
    width: 104,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
  },
  valueText: { fontSize: font.body, fontWeight: '500' },
  swatch: {
    width: 12,
    height: 12,
    borderRadius: 6,
    marginRight: spacing.xs + 2,
    borderWidth: 1,
    borderColor: 'rgba(0,0,0,0.35)',
  },
  chevron: { width: 16, height: 16 },
  divider: {
    height: 1,
    backgroundColor: 'rgba(255,255,255,0.08)',
    marginVertical: spacing.sm,
    marginHorizontal: spacing.md,
  },
  frame: {
    borderRadius: radius.card,
    overflow: 'hidden',
    backgroundColor: '#000000',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.12)',
  },
  sceneFallback: { backgroundColor: colors.surfaceAlt },
  caption: { color: colors.textDim, fontSize: font.small, marginTop: spacing.sm },
  hint: { color: colors.textFaint, fontSize: font.small, marginTop: 2 },
  server: { marginTop: spacing.lg },
  serverTitle: { color: colors.textDim, fontSize: font.small, fontWeight: '600' },
  serverUrl: { color: colors.text, fontSize: font.body, marginTop: 2 },
  fullscreen: { backgroundColor: '#000000' },
  fullHint: {
    position: 'absolute',
    top: spacing.xl,
    alignSelf: 'center',
    alignItems: 'center',
    backgroundColor: 'rgba(20,20,20,0.9)',
    borderRadius: 10,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.08)',
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm,
  },
  fullHintTitle: { color: colors.text, fontSize: font.heading, fontWeight: '600' },
  fullHintText: { color: colors.textDim, fontSize: font.tiny + 1, marginTop: 2 },
});
