import React from 'react';
import { Image, StyleSheet, Text, View } from 'react-native';
import { TVFocusGuideView } from '@amazon-devices/react-native-kepler';
import type { BaseItemDto } from '@jellyfin/sdk/lib/generated-client/models';

import { landscapeUrl } from '../api/images';
import { Focusable } from '../components/Focusable';
import { colors, font, radius, spacing } from '../theme';
import { episodeTag } from './segments';

/** Largura em pixels REAIS da miniatura (o dobro dos dp em que aparece). */
const THUMB_PX = 320;

/**
 * "Pular introducao" (ou o aviso do pulo automatico, com o botao de desfazer).
 * Um botao so, focado ao aparecer: o OK do controle vai direto para ele.
 */
export const SkipOverlay = ({
  note,
  label,
  icon,
  onPress,
}: {
  /** So no aviso do pulo automatico ("Introducao pulada"). */
  note?: string;
  label: string;
  icon: 'forward' | 'replay';
  onPress: () => void;
}) => (
  <TVFocusGuideView style={styles.skip} trapFocusUp trapFocusDown trapFocusLeft trapFocusRight>
    {note ? <Text style={styles.skipNote}>{note}</Text> : null}
    <Focusable
      label={label}
      icon={icon}
      variant="outline"
      focusScale={1.06}
      hasTVPreferredFocus
      onPress={onPress}
    />
  </TVFocusGuideView>
);

/**
 * Cartao do proximo episodio - ou, depois de 3 autoplays seguidos sem tecla, a
 * pergunta "Ainda esta assistindo?". Nada aqui pede o stream do proximo: so a
 * imagem e os metadados que ja vieram da lista de episodios.
 */
export const NextUpCard = ({
  episode,
  kind,
  countdown,
  onWatch,
  onDismiss,
}: {
  episode: BaseItemDto;
  kind: 'next' | 'still';
  /** Segundos ate o autoplay; null = sem autoplay (so o botao). */
  countdown: number | null;
  onWatch: () => void;
  onDismiss: () => void;
}) => {
  const thumb = landscapeUrl(episode, THUMB_PX);
  const tag = episodeTag(episode.ParentIndexNumber, episode.IndexNumber);
  const heading =
    kind === 'still'
      ? 'Ainda está assistindo?'
      : countdown != null
        ? `Próximo episódio em ${countdown} s`
        : 'Próximo episódio';

  return (
    <TVFocusGuideView style={styles.card} trapFocusUp trapFocusDown trapFocusLeft trapFocusRight>
      <Text style={styles.heading}>{heading}</Text>
      <View style={styles.cardBody}>
        <View style={styles.thumbFrame}>
          {thumb ? <Image source={{ uri: thumb }} style={styles.thumb} resizeMode="cover" /> : null}
        </View>
        <View style={styles.info}>
          {tag ? <Text style={styles.tag}>{tag}</Text> : null}
          <Text style={styles.name} numberOfLines={2}>
            {episode.Name ?? ''}
          </Text>
          {episode.Overview ? (
            <Text style={styles.overview} numberOfLines={2}>
              {episode.Overview}
            </Text>
          ) : null}
        </View>
      </View>
      <View style={styles.actions}>
        <Focusable
          label={kind === 'still' ? 'Continuar assistindo' : 'Assistir agora'}
          icon="play"
          hasTVPreferredFocus
          onPress={onWatch}
        />
        <Focusable
          label={kind === 'still' ? 'Parar' : 'Ver créditos'}
          onPress={onDismiss}
          style={styles.spaced}
        />
      </View>
    </TVFocusGuideView>
  );
};

/** Sombra suave sob os paineis (o Vega pode ignorar; nao depende dela para ler). */
const SHADOW = {
  shadowColor: '#000000',
  shadowOffset: { width: 0, height: 8 },
  shadowOpacity: 0.6,
  shadowRadius: 20,
} as const;

// O degrade diagonal do web (rgba 24 -> 10) vira cor solida: faixas de degrade
// num cartao inteiro custam sobredesenho no Stick, e a diferenca nao se ve a 3 m.
const PANEL = {
  ...SHADOW,
  backgroundColor: 'rgba(18,18,18,0.93)',
  borderRadius: 9,
} as const;

/** Margem lateral do HUD do player (4,5% da largura), a mesma dos controles. */
const SIDE = '4.5%';

const styles = StyleSheet.create({
  // Acima do HUD (titulo e barra ocupam ~170 dp do rodape), no canto direito:
  // a legenda fica no centro.
  skip: {
    position: 'absolute',
    right: SIDE,
    bottom: 170,
    alignItems: 'flex-end',
    zIndex: 7,
  },
  skipNote: {
    backgroundColor: 'rgba(20,20,20,0.6)',
    borderRadius: 5,
    color: colors.text,
    fontSize: font.small,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.xs,
    marginBottom: spacing.sm,
    overflow: 'hidden',
  },
  card: {
    ...PANEL,
    position: 'absolute',
    right: SIDE,
    bottom: 36,
    width: 380,
    padding: spacing.md,
    zIndex: 7,
  },
  heading: { color: 'rgba(255,255,255,0.7)', fontSize: font.small, fontWeight: '600' },
  cardBody: { flexDirection: 'row', marginTop: spacing.sm },
  thumbFrame: {
    width: 144,
    height: 81,
    borderRadius: radius.card,
    overflow: 'hidden',
    backgroundColor: colors.surfaceAlt,
  },
  thumb: { width: '100%', height: '100%' },
  info: { flex: 1, marginLeft: spacing.md },
  tag: { color: colors.accent, fontSize: font.small, fontWeight: '700' },
  name: { color: colors.text, fontSize: font.body, fontWeight: '600', marginTop: 2 },
  overview: { color: colors.textDim, fontSize: font.tiny + 1, marginTop: spacing.xs },
  actions: { flexDirection: 'row', marginTop: spacing.md },
  spaced: { marginLeft: spacing.sm },
});
