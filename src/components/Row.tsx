import React, { useCallback } from 'react';
import { Dimensions, StyleSheet, Text, View } from 'react-native';
import { FlashList } from '@shopify/flash-list';
import { TVFocusGuideView } from '@amazon-devices/react-native-kepler';
import type { BaseItemDto } from '@jellyfin/sdk/lib/generated-client/models';

import { Poster, POSTER_BLOCK_HEIGHT } from './Poster';
import { colors, font, spacing } from '../theme';

const SCREEN_WIDTH = Dimensions.get('window').width;

type Props = {
  title: string;
  items: BaseItemDto[];
  onSelect: (item: BaseItemDto) => void;
  preferFocus?: boolean;
};

/**
 * Linha horizontal de posteres.
 *
 * `TVFocusGuideView autoFocus` lembra o ultimo item focado da linha - e o unico
 * mecanismo de restauracao de foco que existe no Vega. `trapFocusRight` impede
 * que o direcional pule para outra linha ao chegar no fim desta.
 * `removeClippedSubviews={false}` e obrigatorio: itens desmontados perdem o foco.
 */
export const Row = ({ title, items, onSelect, preferFocus }: Props) => {
  const renderItem = useCallback(
    ({ item, index }: { item: BaseItemDto; index: number }) => (
      <Poster
        item={item}
        onPress={onSelect}
        hasTVPreferredFocus={preferFocus && index === 0}
      />
    ),
    [onSelect, preferFocus],
  );

  if (items.length === 0) return null;

  return (
    <View style={styles.block}>
      <Text style={styles.title}>{title}</Text>
      <TVFocusGuideView autoFocus trapFocusRight style={styles.guide}>
        <FlashList
          horizontal
          data={items}
          renderItem={renderItem}
          keyExtractor={(item, index) => item.Id ?? `row-${index}`}
          removeClippedSubviews={false}
          showsHorizontalScrollIndicator={false}
          drawDistance={SCREEN_WIDTH}
        />
      </TVFocusGuideView>
    </View>
  );
};

const styles = StyleSheet.create({
  block: { marginBottom: spacing.lg },
  title: {
    color: colors.text,
    fontSize: font.heading,
    fontWeight: '600',
    marginBottom: spacing.sm,
  },
  guide: { height: POSTER_BLOCK_HEIGHT },
});
