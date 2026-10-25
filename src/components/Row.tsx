import React, {memo, useCallback} from 'react';
import {Dimensions, StyleSheet, Text, View} from 'react-native';
import {FlashList} from '@shopify/flash-list';
import {TVFocusGuideView} from '@amazon-devices/react-native-kepler';
import type {BaseItemDto} from '@jellyfin/sdk/lib/generated-client/models';

import {Poster, cardBlockHeight, type CardShape} from './Poster';
import {colors, font, spacing} from '../theme';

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
 * (12 a 16 na Home, uma temporada nos episodios), entao renderizar com folga
 * custa pouco e resolve.
 */
const DRAW_DISTANCE = SCREEN_WIDTH * 6;

/** Folga em volta da linha para o cartao focado crescer sem ser cortado. */
const FOCUS_ROOM = spacing.sm + 2;

type Props = {
  title: string;
  items: BaseItemDto[];
  onSelect: (item: BaseItemDto) => void;
  onItemFocus?: (item: BaseItemDto) => void;
  /** Chamado com `rowKey` quando o foco entra na linha (a Home encaixa a linha no topo). */
  onRowFocus?: (rowKey: string) => void;
  rowKey?: string;
  shape?: CardShape;
  context?: 'default' | 'season';
  preferFocus?: boolean;
};

/**
 * Linha horizontal de cartoes.
 *
 * `TVFocusGuideView autoFocus` lembra o ultimo item focado da linha - e o unico
 * mecanismo de restauracao de foco que existe no Vega. `trapFocusRight` impede
 * que o direcional pule para outra linha ao chegar no fim desta.
 * `removeClippedSubviews={false}` e obrigatorio: itens desmontados perdem o foco.
 */
const RowView = ({
  title,
  items,
  onSelect,
  onItemFocus,
  onRowFocus,
  rowKey,
  shape = 'portrait',
  context = 'default',
  preferFocus,
}: Props) => {
  const handleFocus = useCallback(
    (item: BaseItemDto) => {
      onItemFocus?.(item);
      if (rowKey) onRowFocus?.(rowKey);
    },
    [onItemFocus, onRowFocus, rowKey],
  );

  const renderItem = useCallback(
    ({item, index}: {item: BaseItemDto; index: number}) => (
      <Poster
        item={item}
        shape={shape}
        context={context}
        onPress={onSelect}
        onFocus={handleFocus}
        hasTVPreferredFocus={preferFocus && index === 0}
      />
    ),
    [onSelect, handleFocus, shape, context, preferFocus],
  );

  if (items.length === 0) return null;

  return (
    <View style={styles.block}>
      <Text style={styles.title}>{title}</Text>
      <TVFocusGuideView
        autoFocus
        trapFocusRight
        style={[
          styles.guide,
          {height: cardBlockHeight(shape) + FOCUS_ROOM * 2},
        ]}>
        <FlashList
          horizontal
          data={items}
          renderItem={renderItem}
          keyExtractor={(item, index) => item.Id ?? `row-${index}`}
          removeClippedSubviews={false}
          showsHorizontalScrollIndicator={false}
          drawDistance={DRAW_DISTANCE}
          contentContainerStyle={styles.content}
        />
      </TVFocusGuideView>
    </View>
  );
};

export const Row = memo(RowView);

const styles = StyleSheet.create({
  block: {marginBottom: spacing.sm},
  title: {
    color: colors.text,
    fontSize: font.heading,
    fontWeight: '600',
    marginBottom: spacing.xs,
  },
  // A linha sangra para a esquerda na mesma medida da folga, para o primeiro
  // cartao continuar alinhado com o titulo.
  guide: {marginLeft: -FOCUS_ROOM, marginRight: -spacing.xl},
  content: {paddingHorizontal: FOCUS_ROOM, paddingVertical: FOCUS_ROOM},
});
