import React, { memo, useCallback, useRef, useState } from 'react';
import { Image, InteractionManager, Pressable, StyleSheet, Text, View } from 'react-native';
import type { BaseItemDto } from '@jellyfin/sdk/lib/generated-client/models';

import { displayLabel, watchedFraction } from '../api/library';
import { posterUrl } from '../api/images';
import { colors, font, spacing } from '../theme';

export const POSTER_WIDTH = 150;
export const POSTER_HEIGHT = 225; // proporcao 2:3 de capa
export const POSTER_BLOCK_HEIGHT = POSTER_HEIGHT + 46; // + legenda

type Props = {
  item: BaseItemDto;
  onPress: (item: BaseItemDto) => void;
  onFocus?: () => void;
  hasTVPreferredFocus?: boolean;
};

const PosterCard = ({ item, onPress, onFocus, hasTVPreferredFocus }: Props) => {
  const [focused, setFocused] = useState(false);
  const interaction = useRef<{ cancel: () => void } | null>(null);

  // Debounce do estado de foco pelo InteractionManager: sem isso a borda pisca
  // quando o usuario varre o direcional rapido. Truque do sample da Amazon.
  const handleFocus = useCallback(() => {
    onFocus?.();
    interaction.current = InteractionManager.runAfterInteractions(() => setFocused(true));
  }, [onFocus]);

  const handleBlur = useCallback(() => {
    interaction.current?.cancel();
    setFocused(false);
  }, []);

  const uri = posterUrl(item);
  const progress = watchedFraction(item);

  return (
    <Pressable
      role="button"
      onPress={() => onPress(item)}
      onFocus={handleFocus}
      onBlur={handleBlur}
      hasTVPreferredFocus={hasTVPreferredFocus}
      style={styles.container}>
      <View style={[styles.art, focused && styles.artFocused]}>
        {uri ? (
          <Image source={{ uri }} style={styles.image} resizeMode="cover" />
        ) : (
          <View style={[styles.image, styles.placeholder]}>
            <Text style={styles.placeholderText} numberOfLines={3}>
              {item.Name ?? '?'}
            </Text>
          </View>
        )}
        {progress > 0 ? (
          <View style={styles.progressTrack}>
            <View style={[styles.progressFill, { width: `${progress * 100}%` }]} />
          </View>
        ) : null}
      </View>
      <Text style={[styles.label, focused && styles.labelFocused]} numberOfLines={2}>
        {displayLabel(item)}
      </Text>
    </Pressable>
  );
};

export const Poster = memo(PosterCard);

const styles = StyleSheet.create({
  container: { width: POSTER_WIDTH, marginRight: spacing.md },
  art: {
    width: POSTER_WIDTH,
    height: POSTER_HEIGHT,
    borderRadius: 6,
    borderWidth: 3,
    borderColor: 'transparent',
    backgroundColor: colors.surface,
    overflow: 'hidden',
  },
  artFocused: { borderColor: colors.focusRing },
  image: { width: '100%', height: '100%' },
  placeholder: { alignItems: 'center', justifyContent: 'center', padding: spacing.xs },
  placeholderText: { color: colors.textDim, fontSize: font.small, textAlign: 'center' },
  progressTrack: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    height: 4,
    backgroundColor: 'rgba(0,0,0,0.55)',
  },
  progressFill: { height: 4, backgroundColor: colors.ok },
  label: {
    color: colors.textDim,
    fontSize: font.small,
    marginTop: spacing.xs,
    lineHeight: 18,
  },
  labelFocused: { color: colors.text },
});
