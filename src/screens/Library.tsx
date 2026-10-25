import React, { useCallback, useEffect, useRef } from 'react';
import { Dimensions, StyleSheet, Text, View } from 'react-native';
import { FlashList } from '@shopify/flash-list';
import { TVFocusGuideView } from '@amazon-devices/react-native-kepler';
import { useNavigation, useRoute } from '@amazon-devices/react-navigation__native';
import { useInfiniteQuery } from '@tanstack/react-query';
import type { BaseItemDto } from '@jellyfin/sdk/lib/generated-client/models';

import { fetchLibraryItems } from '../api/library';
import { CARD, CARD_GAP, Poster, cardBlockHeight } from '../components/Poster';
import type { Nav, ScreenRoute } from '../navigation';
import { say } from '../debug/log';
import { FocusScope, useFocusMemory } from '../hooks/useFocusMemory';
import { useSession } from '../store/session';
import { colors, font, spacing } from '../theme';

const SCREEN_WIDTH = Dimensions.get('window').width;
const COLUMNS = Math.max(
  3,
  Math.floor((SCREEN_WIDTH - spacing.xl * 2) / (CARD.portrait.width + CARD_GAP)),
);
/** Folga para o cartao focado crescer sem ser cortado pela borda da grade. */
const FOCUS_ROOM = spacing.sm + 2;

const NOUNS: Record<string, [string, string]> = {
  movies: ['filme', 'filmes'],
  tvshows: ['série', 'séries'],
  boxsets: ['coleção', 'coleções'],
};

const countLabel = (total: number, collectionType?: string | null) => {
  const [one, many] = NOUNS[collectionType ?? ''] ?? ['item', 'itens'];
  return `${total} ${total === 1 ? one : many}`;
};

export const Library = () => {
  const navigation = useNavigation<Nav>();
  const { params } = useRoute<ScreenRoute<'Library'>>();
  const userId = useSession(s => s.userId)!;

  const focusScope = useFocusMemory('biblioteca');

  const query = useInfiniteQuery({
    queryKey: ['library', params.id],
    initialPageParam: 0,
    queryFn: ({ pageParam }) =>
      fetchLibraryItems({
        userId,
        parentId: params.id,
        collectionType: params.collectionType,
        startIndex: pageParam,
      }),
    getNextPageParam: (lastPage, pages) => {
      const loaded = pages.reduce((sum, p) => sum + p.items.length, 0);
      return loaded < lastPage.total ? loaded : undefined;
    },
  });

  const items = query.data?.pages.flatMap(p => p.items) ?? [];
  const total = query.data?.pages[0]?.total;

  useEffect(() => {
    say(`tela Library: ${params.name} (${params.id}) tipo=${params.collectionType}`);
  }, [params]);

  useEffect(() => {
    if (query.data) say(`Library ${params.name}: ${items.length} itens carregados`);
  }, [query.data, items.length, params.name]);

  const openItem = useCallback(
    (item: BaseItemDto) => {
      if (item.Id) navigation.navigate('Details', { id: item.Id });
    },
    [navigation],
  );

  // O objeto `query` do useInfiniteQuery ganha identidade nova a cada render
  // (isFetching alterna), entao nao pode entrar nas deps do renderItem: isso
  // invalidaria a memoizacao do FlashList e re-renderizaria todas as celulas
  // durante o scroll. As partes mutaveis vao para refs.
  const paging = useRef({ count: 0, hasNext: false, fetching: false, fetchNext: query.fetchNextPage });
  paging.current = {
    count: items.length,
    hasNext: query.hasNextPage,
    fetching: query.isFetchingNextPage,
    fetchNext: query.fetchNextPage,
  };

  // Paginacao disparada pela proximidade do FOCO, nao pelo scroll: numa TV o
  // usuario navega com o direcional e o onEndReached sozinho chega tarde demais.
  const renderItem = useCallback(
    ({ item, index }: { item: BaseItemDto; index: number }) => (
      <View
        style={styles.cell}
        onFocus={() => {
          const { count, hasNext, fetching, fetchNext } = paging.current;
          if (index >= count - COLUMNS * 2 && hasNext && !fetching) {
            void fetchNext();
          }
        }}>
        <Poster item={item} onPress={openItem} hasTVPreferredFocus={index === 0} />
      </View>
    ),
    [openItem],
  );

  return (
    <FocusScope.Provider value={focusScope}>
    <View style={styles.screen}>
      <View style={styles.header}>
        <Text style={styles.title} numberOfLines={1}>
          {params.name}
        </Text>
        {total != null ? <Text style={styles.count}>{countLabel(total, params.collectionType)}</Text> : null}
      </View>

      {query.isLoading ? <Text style={styles.dim}>Carregando…</Text> : null}
      {query.error ? (
        <Text style={styles.error}>{String((query.error as Error).message)}</Text>
      ) : null}
      {!query.isLoading && items.length === 0 ? (
        <Text style={styles.dim}>Esta biblioteca está vazia.</Text>
      ) : null}

      <TVFocusGuideView autoFocus style={styles.guide}>
        <FlashList
          data={items}
          renderItem={renderItem}
          keyExtractor={(item, index) => item.Id ?? `cell-${index}`}
          numColumns={COLUMNS}
          removeClippedSubviews={false}
          drawDistance={cardBlockHeight('portrait') * 4}
          contentContainerStyle={styles.gridContent}
          onEndReached={() => {
            if (query.hasNextPage && !query.isFetchingNextPage) void query.fetchNextPage();
          }}
          onEndReachedThreshold={1}
        />
      </TVFocusGuideView>
    </View>
    </FocusScope.Provider>
  );
};

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: colors.background,
    paddingHorizontal: spacing.xl,
    paddingTop: spacing.xl,
  },
  header: { flexDirection: 'row', alignItems: 'baseline', marginBottom: spacing.xs },
  title: { color: colors.text, fontSize: font.title + 4, fontWeight: 'bold', flexShrink: 1 },
  count: { color: colors.textDim, fontSize: font.body, marginLeft: spacing.md },
  // A grade sangra para a esquerda na mesma medida da folga, para a primeira
  // coluna continuar alinhada com o titulo.
  guide: { flex: 1, marginHorizontal: -FOCUS_ROOM },
  gridContent: { paddingHorizontal: FOCUS_ROOM, paddingTop: FOCUS_ROOM, paddingBottom: spacing.xl },
  cell: { marginBottom: spacing.sm },
  dim: { color: colors.textDim, fontSize: font.body, marginBottom: spacing.sm },
  error: { color: colors.danger, fontSize: font.body, marginBottom: spacing.sm },
});
