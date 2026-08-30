import React, { useCallback, useEffect, useRef } from 'react';
import { Dimensions, StyleSheet, Text, View } from 'react-native';
import { FlashList } from '@shopify/flash-list';
import { TVFocusGuideView } from '@amazon-devices/react-native-kepler';
import { useNavigation, useRoute } from '@amazon-devices/react-navigation__native';
import { useInfiniteQuery } from '@tanstack/react-query';
import type { BaseItemDto } from '@jellyfin/sdk/lib/generated-client/models';

import { PAGE_SIZE, fetchLibraryItems } from '../api/library';
import { Poster, POSTER_BLOCK_HEIGHT, POSTER_WIDTH } from '../components/Poster';
import type { Nav, ScreenRoute } from '../navigation';
import { say } from '../debug/log';
import { useFocusMemory } from '../hooks/useFocusMemory';
import { useSession } from '../store/session';
import { colors, font, spacing } from '../theme';

const SCREEN_WIDTH = Dimensions.get('window').width;
const COLUMNS = Math.max(3, Math.floor((SCREEN_WIDTH - spacing.xl * 2) / (POSTER_WIDTH + spacing.md)));

export const Library = () => {
  const navigation = useNavigation<Nav>();
  const { params } = useRoute<ScreenRoute<'Library'>>();
  const userId = useSession(s => s.userId)!;

  useFocusMemory();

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
    <View style={styles.screen}>
      <Text style={styles.title}>{params.name}</Text>
      {query.isLoading ? <Text style={styles.dim}>Carregando...</Text> : null}
      {query.error ? (
        <Text style={styles.error}>{String((query.error as Error).message)}</Text>
      ) : null}
      {!query.isLoading && items.length === 0 ? (
        <Text style={styles.dim}>Esta biblioteca esta vazia.</Text>
      ) : null}

      <TVFocusGuideView autoFocus style={styles.guide}>
        <FlashList
          data={items}
          renderItem={renderItem}
          keyExtractor={(item, index) => item.Id ?? `cell-${index}`}
          numColumns={COLUMNS}
          removeClippedSubviews={false}
          drawDistance={POSTER_BLOCK_HEIGHT * 4}
          onEndReached={() => {
            if (query.hasNextPage && !query.isFetchingNextPage) void query.fetchNextPage();
          }}
          onEndReachedThreshold={1}
        />
      </TVFocusGuideView>
    </View>
  );
};

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: colors.background,
    paddingHorizontal: spacing.xl,
    paddingTop: spacing.lg,
  },
  title: {
    color: colors.text,
    fontSize: font.title,
    fontWeight: 'bold',
    marginBottom: spacing.md,
  },
  guide: { flex: 1 },
  cell: { marginBottom: spacing.md },
  dim: { color: colors.textDim, fontSize: font.body, marginBottom: spacing.sm },
  error: { color: colors.danger, fontSize: font.body, marginBottom: spacing.sm },
});
