import React, { memo, useCallback, useContext, useRef } from 'react';
import { Animated, Image, Pressable, StyleSheet, Text, View } from 'react-native';
import type { BaseItemDto } from '@jellyfin/sdk/lib/generated-client/models';

import { icons } from '../assets';
import { cardLines, watchedFraction } from '../api/library';
import { landscapeUrl, posterUrl } from '../api/images';
import { FocusScope, noteFocus } from '../hooks/useFocusMemory';
import { useFocusScale } from '../hooks/useFocusScale';
import { colors, font, radius, spacing } from '../theme';

export type CardShape = 'portrait' | 'landscape';

/** Medidas em dp. Retrato e 2:3 (capa), paisagem e 16:9 (quadro do episodio, thumb). */
export const CARD = {
  portrait: { width: 112, height: 168 },
  landscape: { width: 208, height: 117 },
} as const;

/** Espaco entre cartoes. Precisa absorver o crescimento do foco (7% de cada lado). */
export const CARD_GAP = spacing.md;
/** Duas linhas de texto sob a imagem. */
const LABEL_HEIGHT = 38;

export const cardBlockHeight = (shape: CardShape) => CARD[shape].height + spacing.sm + LABEL_HEIGHT;

/**
 * Formato dos cartoes de uma biblioteca. Os videos de "Esportes" (homevideos) tem
 * imagem 16:9 ou nenhuma; num cartao de capa 2:3 a imagem saia cortada ao meio.
 */
export const shapeForLibrary = (collectionType?: string | null): CardShape =>
  collectionType === 'homevideos' ? 'landscape' : 'portrait';

type Props = {
  item: BaseItemDto;
  onPress: (item: BaseItemDto) => void;
  /** Recebe o item, para a Home trocar o destaque sem um closure por cartao. */
  onFocus?: (item: BaseItemDto) => void;
  shape?: CardShape;
  /** 'season': episodio dentro da propria serie - mostra "4. Titulo" e a duracao. */
  context?: 'default' | 'season';
  hasTVPreferredFocus?: boolean;
};

const PosterCard = ({
  item,
  onPress,
  onFocus,
  shape = 'portrait',
  context = 'default',
  hasTVPreferredFocus,
}: Props) => {
  const pressRef = useRef<View>(null);
  const scope = useContext(FocusScope);
  const notify = useCallback(() => {
    noteFocus(scope, pressRef.current);
    onFocus?.(item);
  }, [scope, onFocus, item]);
  const { focused, scale, handleFocus, handleBlur } = useFocusScale(notify);

  const size = CARD[shape];
  const uri = shape === 'landscape' ? landscapeUrl(item) : posterUrl(item);
  const progress = watchedFraction(item);
  const played = item.UserData?.Played === true;
  const [title, subtitle] = cardLines(item, context);

  return (
    <Pressable
      ref={pressRef}
      role="button"
      onPress={() => onPress(item)}
      onFocus={handleFocus}
      onBlur={handleBlur}
      hasTVPreferredFocus={hasTVPreferredFocus}
      // Altura FIXA, com ou sem a segunda linha (ano): medido na TV, cartoes sem
      // ano deixavam linhas da grade mais baixas, o FlashList corrigia a posicao
      // das linhas de cima ao subir, e o foco pulava de linha (39, 38, 28, 37...)
      // com a thread de JS travada ate 2,9 s re-renderizando janelas inteiras.
      style={{ width: size.width, height: cardBlockHeight(shape), marginRight: CARD_GAP }}>
      <Animated.View
        style={[
          styles.art,
          { width: size.width, height: size.height, transform: [{ scale }] },
          focused && styles.artFocused,
        ]}>
        {uri ? (
          <Image source={{ uri }} style={styles.image} resizeMode="cover" />
        ) : (
          <View style={[styles.image, styles.placeholder]}>
            <Text style={styles.placeholderText} numberOfLines={3}>
              {item.Name ?? '?'}
            </Text>
          </View>
        )}
        {played ? (
          <View style={styles.badge}>
            <Image source={icons.check} style={styles.badgeIcon} />
          </View>
        ) : null}
        {progress > 0 && !played ? (
          <View style={styles.progressTrack}>
            <View style={[styles.progressFill, { width: `${progress * 100}%` }]} />
          </View>
        ) : null}
      </Animated.View>
      <Text style={[styles.title, focused && styles.titleFocused]} numberOfLines={1}>
        {title}
      </Text>
      {subtitle ? (
        <Text style={styles.subtitle} numberOfLines={1}>
          {subtitle}
        </Text>
      ) : null}
    </Pressable>
  );
};

export const Poster = memo(PosterCard);

const styles = StyleSheet.create({
  art: {
    borderRadius: radius.card,
    borderWidth: 2,
    borderColor: 'transparent',
    backgroundColor: colors.surface,
    overflow: 'hidden',
  },
  artFocused: { borderColor: colors.focus },
  image: { width: '100%', height: '100%' },
  placeholder: {
    alignItems: 'center',
    justifyContent: 'center',
    padding: spacing.sm,
    backgroundColor: colors.surfaceAlt,
  },
  placeholderText: { color: colors.textDim, fontSize: font.small, textAlign: 'center' },
  badge: {
    position: 'absolute',
    top: spacing.xs + 2,
    right: spacing.xs + 2,
    width: 20,
    height: 20,
    borderRadius: 10,
    backgroundColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  badgeIcon: { width: 14, height: 14, tintColor: '#ffffff' },
  progressTrack: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    height: 4,
    backgroundColor: 'rgba(0,0,0,0.6)',
  },
  progressFill: { height: 4, backgroundColor: colors.accent },
  title: {
    color: colors.textDim,
    fontSize: font.small,
    fontWeight: '500',
    marginTop: spacing.sm,
    lineHeight: 16,
  },
  titleFocused: { color: colors.text },
  subtitle: { color: colors.textFaint, fontSize: font.tiny + 1, lineHeight: 15 },
});
