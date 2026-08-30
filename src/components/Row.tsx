import React, { useCallback } from 'react';
import { Dimensions, StyleSheet, Text, View } from 'react-native';
import { FlashList } from '@shopify/flash-list';
import { TVFocusGuideView } from '@amazon-devices/react-native-kepler';
import type { BaseItemDto } from '@jellyfin/sdk/lib/generated-client/models';

import { Poster, POSTER_BLOCK_HEIGHT } from './Poster';
import { colors, font, spacing } from '../theme';

// A tela reporta 960 dp de largura, nao 1920: o Vega desenha em escala 2x.
const SCREEN_WIDTH = Dimensions.get('window').width;

/**
 * Quanto renderizar alem da janela.
 *
 * Estava em uma largura de tela, e isso CORTAVA a linha: com 960 dp e posteres
 * de 166 dp, o FlashList montava ~8 itens, e o foco nao passa de item que nao
 * esta montado. Uma temporada de 9 ou 10 episodios aparecia com 8 - o dado
 * vinha inteiro do servidor, era a lista que parava.
 *
 * Virtualizacao e foco de TV se atrapalham; este mesmo arquivo ja precisava de
 * `removeClippedSubviews={false}` pelo mesmo motivo. As linhas aqui sao curtas
 * (12 na Home, uma temporada nos episodios), entao renderizar com folga custa
 * pouco e resolve.
 */
const DRAW_DISTANCE = SCREEN_WIDTH * 6;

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
          drawDistance={DRAW_DISTANCE}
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
