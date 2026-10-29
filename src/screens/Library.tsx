import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Dimensions, StyleSheet, Text, View } from 'react-native';
import { FlashList, type FlashListRef } from '@shopify/flash-list';
import { FocusManager, TVFocusGuideView, TextInput } from '@amazon-devices/react-native-kepler';
import { useNavigation, useRoute } from '@amazon-devices/react-navigation__native';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import type { BaseItemDto } from '@jellyfin/sdk/lib/generated-client/models';

import {
  DEFAULT_LIBRARY_QUERY,
  LIBRARY_FILTERS,
  LIBRARY_SORTS,
  fetchGenres,
  fetchLibraryItems,
  type LibraryFilterKey,
  type LibraryQuery,
  type LibrarySortKey,
} from '../api/library';
import { Focusable } from '../components/Focusable';
import { OptionMenu } from '../components/OptionMenu';
import {
  CARD,
  CARD_GAP,
  Poster,
  cardBlockHeight,
  shapeForLibrary,
  type CardShape,
} from '../components/Poster';
import type { Nav, ScreenRoute } from '../navigation';
import { say, sayMem } from '../debug/log';
import { setBackInterceptor } from '../hooks/backInterceptor';
import { FocusScope, useFocusMemory } from '../hooks/useFocusMemory';
import { queryFor, useLibraryFilters } from '../store/libraryFilters';
import { useSession } from '../store/session';
import { colors, font, radius, spacing } from '../theme';

const SCREEN_WIDTH = Dimensions.get('window').width;
const columnsFor = (shape: CardShape) =>
  Math.max(3, Math.floor((SCREEN_WIDTH - spacing.xl * 2) / (CARD[shape].width + CARD_GAP)));
/** Folga para o cartao focado crescer sem ser cortado pela borda da grade. */
const FOCUS_ROOM = spacing.sm + 2;
/** Busca dentro da biblioteca: espera depois da ultima letra, como a busca global. */
const SEARCH_DEBOUNCE_MS = 600;
/** Espera antes de devolver o foco a um botao (o nativo precisa desmontar o menu). */
const REFOCUS_DELAY_MS = 120;
/**
 * Rolagem da grade ao trocar de linha. Medido na TV, descendo 40 e subindo 45:
 * animada, 8 picos de 400-990 ms de JS travado (cada passo da animacao recalcula
 * a janela do FlashList); sem animacao, 5-6 picos, o pior de 800 ms.
 */
const GRID_SCROLL_ANIMATED = false;

const NOUNS: Record<string, [string, string]> = {
  movies: ['filme', 'filmes'],
  tvshows: ['série', 'séries'],
  boxsets: ['coleção', 'coleções'],
  homevideos: ['vídeo', 'vídeos'],
};

const countLabel = (total: number, collectionType?: string | null) => {
  const [one, many] = NOUNS[collectionType ?? ''] ?? ['item', 'itens'];
  return `${total} ${total === 1 ? one : many}`;
};

type MenuKind = 'sort' | 'filter' | 'genre';

const isDefaultQuery = (q: LibraryQuery) =>
  q.sort === 'name' && q.filter === 'all' && !q.genreId && !q.term;

export const Library = () => {
  const navigation = useNavigation<Nav>();
  const { params } = useRoute<ScreenRoute<'Library'>>();
  const userId = useSession(s => s.userId)!;
  const shape = shapeForLibrary(params.collectionType);
  const columns = columnsFor(shape);

  const focusScope = useFocusMemory('biblioteca');

  // --- ordenacao, filtro, genero e busca (guardados por biblioteca) ------------
  const byLibrary = useLibraryFilters(s => s.byLibrary);
  const setStoredQuery = useLibraryFilters(s => s.setQuery);
  const libQuery = queryFor(byLibrary, params.id);
  const update = useCallback(
    (patch: Partial<LibraryQuery>) => {
      const atual = queryFor(useLibraryFilters.getState().byLibrary, params.id);
      setStoredQuery(params.id, { ...atual, ...patch });
    },
    [params.id, setStoredQuery],
  );

  const query = useInfiniteQuery({
    queryKey: ['library', params.id, libQuery.sort, libQuery.filter, libQuery.genreId, libQuery.term],
    initialPageParam: 0,
    queryFn: ({ pageParam }) =>
      fetchLibraryItems({
        userId,
        parentId: params.id,
        collectionType: params.collectionType,
        startIndex: pageParam,
        query: libQuery,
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
    sayMem('Library');
  }, [params]);

  useEffect(() => {
    say(
      `Library ${params.name}: ordem=${libQuery.sort} mostrar=${libQuery.filter} ` +
        `genero=${libQuery.genreName ?? 'todos'} busca='${libQuery.term}'`,
    );
  }, [params.name, libQuery.sort, libQuery.filter, libQuery.genreName, libQuery.term]);

  useEffect(() => {
    if (!query.data) return;
    say(`Library ${params.name}: ${items.length} itens carregados`);
    sayMem(`Library ${items.length} itens`);
  }, [query.data, items.length, params.name]);

  const openItem = useCallback(
    (item: BaseItemDto) => {
      if (item.Id) navigation.navigate('Details', { id: item.Id });
    },
    [navigation],
  );

  // --- foco devolvido ao botao que abriu o menu ou a busca ---------------------
  const searchRef = useRef<View | null>(null);
  const sortRef = useRef<View | null>(null);
  const filterRef = useRef<View | null>(null);
  const genreRef = useRef<View | null>(null);
  const refocus = useCallback((ref: React.MutableRefObject<View | null>) => {
    setTimeout(() => {
      try {
        if (ref.current) FocusManager.focus(ref.current as any);
      } catch (err: any) {
        say(`foco: biblioteca nao devolveu o foco: ${err?.message ?? err}`);
      }
    }, REFOCUS_DELAY_MS);
  }, []);

  // --- menus -------------------------------------------------------------------
  const [menu, setMenu] = useState<MenuKind | null>(null);
  const menuRef = useRef<MenuKind | null>(null);
  // Generos so sao buscados na primeira vez que o menu abre: nem toda visita a
  // biblioteca usa o filtro, e cada pedido custa no Stick.
  const [genresWanted, setGenresWanted] = useState(false);
  const genres = useQuery({
    queryKey: ['genres', params.id],
    queryFn: () => fetchGenres({ userId, parentId: params.id, collectionType: params.collectionType }),
    enabled: genresWanted,
    staleTime: 30 * 60_000,
  });

  const openMenu = useCallback((kind: MenuKind) => {
    if (kind === 'genre') setGenresWanted(true);
    menuRef.current = kind;
    setMenu(kind);
  }, []);

  const closeMenu = useCallback(() => {
    const kind = menuRef.current;
    menuRef.current = null;
    setMenu(null);
    if (kind) refocus(kind === 'sort' ? sortRef : kind === 'filter' ? filterRef : genreRef);
  }, [refocus]);

  // Voltar com o menu aberto fecha so o menu.
  useEffect(
    () =>
      setBackInterceptor(() => {
        if (!menuRef.current) return false;
        closeMenu();
        return true;
      }),
    [closeMenu],
  );

  // --- busca dentro da biblioteca ------------------------------------------------
  const [searching, setSearching] = useState(false);
  const [text, setText] = useState(libQuery.term);
  useEffect(() => {
    if (!searching) return;
    const timer = setTimeout(() => update({ term: text.trim() }), SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [text, searching, update]);

  const startSearch = useCallback(() => {
    setText(libQuery.term);
    setSearching(true);
  }, [libQuery.term]);

  const endSearch = useCallback(() => {
    setSearching(false);
    update({ term: text.trim() });
    refocus(searchRef);
  }, [text, update, refocus]);

  const clearAll = useCallback(() => {
    setText('');
    setStoredQuery(params.id, DEFAULT_LIBRARY_QUERY);
    refocus(searchRef);
  }, [params.id, setStoredQuery, refocus]);

  // O primeiro cartao recebe o foco so ao ENTRAR na tela. Trocar o filtro
  // remonta a grade, e o foco preferido roubaria o foco do botao do filtro.
  const gridEnteredRef = useRef(false);
  // Linha da grade com foco, para cruzar com os travamentos no log dos testes.
  const gridRowRef = useRef(-1);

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

  const listRef = useRef<FlashListRef<BaseItemDto>>(null);

  // Paginacao disparada pela proximidade do FOCO, nao pelo scroll: numa TV o
  // usuario navega com o direcional e o onEndReached sozinho chega tarde demais.
  const renderItem = useCallback(
    ({ item, index }: { item: BaseItemDto; index: number }) => (
      <View
        style={styles.cell}
        onFocus={() => {
          gridEnteredRef.current = true;
          const row = Math.floor(index / columns);
          if (row !== gridRowRef.current) {
            gridRowRef.current = row;
            say(`library: grade linha ${row}`);
            // A rolagem segue o foco a partir do JS: a linha focada fica sempre
            // perto do topo. Deixada so com a rolagem nativa do foco, a janela do
            // FlashList ficava para tras ao subir rapido, a linha focada saia
            // dela e a celula focada era reciclada para outro item (medido: o
            // foco "pulava" 27 -> 40, 23 -> 34...).
            listRef.current?.scrollToIndex({ index, viewPosition: 0.15, animated: GRID_SCROLL_ANIMATED });
          }
          const { count, hasNext, fetching, fetchNext } = paging.current;
          if (index >= count - columns * 2 && hasNext && !fetching) {
            void fetchNext();
          }
        }}>
        <Poster
          item={item}
          onPress={openItem}
          shape={shape}
          hasTVPreferredFocus={index === 0 && !gridEnteredRef.current}
        />
      </View>
    ),
    [openItem, shape, columns],
  );

  const sortShort = LIBRARY_SORTS.find(s => s.key === libQuery.sort)?.short ?? 'A–Z';
  const filterLabel = LIBRARY_FILTERS.find(f => f.key === libQuery.filter)?.label ?? 'Todos';
  // Ordenar nao tira nada da grade; filtro, genero e busca tiram.
  const narrowed = libQuery.filter !== 'all' || !!libQuery.genreId || !!libQuery.term;
  const changed = !isDefaultQuery(libQuery);

  return (
    <FocusScope.Provider value={focusScope}>
    <View style={styles.screen}>
      <View style={styles.header}>
        <Text style={styles.title} numberOfLines={1}>
          {params.name}
        </Text>
        {total != null ? (
          <Text style={styles.count}>
            {countLabel(total, params.collectionType)}
            {narrowed ? ' com estes filtros' : ''}
          </Text>
        ) : null}
      </View>

      {/* Controles: ↑ a partir da primeira linha da grade. Presos na horizontal
          para o direcional nao sair da barra pelas pontas. */}
      <TVFocusGuideView style={styles.controls} trapFocusLeft trapFocusRight>
        {searching ? (
          <TextInput
            value={text}
            onChangeText={setText}
            placeholder={`Buscar em ${params.name}`}
            placeholderTextColor={colors.textFaint}
            autoCapitalize="none"
            autoCorrect={false}
            returnKeyType="search"
            showSoftInputOnFocus
            keyboardUiMode="half-screen"
            auxOptions={`title:Buscar em ${params.name}`}
            hasTVPreferredFocus
            onFocus={() => say('library: foco campo de busca')}
            onSubmitEditing={endSearch}
            onBlur={endSearch}
            // Medido na TV: fechar o teclado com Voltar nao tira o foco do campo
            // (onBlur nao vem) e ele ficava em modo de edicao.
            onEndEditing={endSearch}
            style={styles.searchInput}
            testID="library_search_input"
          />
        ) : (
          <Focusable
            nativeRef={searchRef}
            icon="search"
            label={libQuery.term ? `"${libQuery.term}"` : 'Buscar'}
            selected={!!libQuery.term}
            onFocus={() => say('library: foco Buscar')}
            onPress={startSearch}
            style={styles.pillOuter}
            contentStyle={styles.pill}
          />
        )}
        <Focusable
          nativeRef={sortRef}
          icon="sort"
          label={`Ordem: ${sortShort}`}
          onFocus={() => say('library: foco Ordem')}
          onPress={() => openMenu('sort')}
          style={styles.pillOuter}
          contentStyle={styles.pill}
        />
        <Focusable
          nativeRef={filterRef}
          icon="filter"
          label={`Mostrar: ${filterLabel}`}
          onFocus={() => say('library: foco Mostrar')}
          onPress={() => openMenu('filter')}
          style={styles.pillOuter}
          contentStyle={styles.pill}
        />
        <Focusable
          nativeRef={genreRef}
          icon="tag"
          label={`Gênero: ${libQuery.genreName ?? 'Todos'}`}
          onFocus={() => say('library: foco Genero')}
          onPress={() => openMenu('genre')}
          style={styles.pillOuter}
          contentStyle={styles.pill}
        />
        {changed ? (
          <Focusable
            icon="close"
            label="Limpar"
            variant="ghost"
            onFocus={() => say('library: foco Limpar')}
            onPress={clearAll}
            style={styles.pillOuter}
            contentStyle={styles.pill}
          />
        ) : null}
      </TVFocusGuideView>

      {query.isLoading ? <Text style={styles.dim}>Carregando…</Text> : null}
      {query.error ? (
        <Text style={styles.error}>{String((query.error as Error).message)}</Text>
      ) : null}
      {!query.isLoading && items.length === 0 ? (
        <Text style={styles.dim}>
          {narrowed ? 'Nada encontrado com estes filtros.' : 'Esta biblioteca está vazia.'}
        </Text>
      ) : null}

      <TVFocusGuideView autoFocus style={styles.guide}>
        <FlashList
          ref={listRef}
          data={items}
          renderItem={renderItem}
          keyExtractor={(item, index) => item.Id ?? `cell-${index}`}
          numColumns={columns}
          removeClippedSubviews={false}
          drawDistance={cardBlockHeight(shape) * 4}
          contentContainerStyle={styles.gridContent}
          onEndReached={() => {
            if (query.hasNextPage && !query.isFetchingNextPage) void query.fetchNextPage();
          }}
          onEndReachedThreshold={1}
        />
      </TVFocusGuideView>

      {menu === 'sort' ? (
        <OptionMenu
          title="Ordenar"
          icon="sort"
          options={LIBRARY_SORTS.map(s => ({ key: s.key, label: s.label }))}
          selected={libQuery.sort}
          onSelect={key => {
            update({ sort: key as LibrarySortKey });
            closeMenu();
          }}
        />
      ) : null}
      {menu === 'filter' ? (
        <OptionMenu
          title="Mostrar"
          icon="filter"
          options={LIBRARY_FILTERS.map(f => ({ key: f.key, label: f.label }))}
          selected={libQuery.filter}
          onSelect={key => {
            update({ filter: key as LibraryFilterKey });
            closeMenu();
          }}
        />
      ) : null}
      {menu === 'genre' ? (
        <OptionMenu
          title="Gênero"
          icon="tag"
          options={[
            { key: '', label: 'Todos' },
            ...(genres.data ?? []).map(g => ({ key: g.id, label: g.name })),
          ]}
          selected={libQuery.genreId ?? ''}
          loadingLabel={
            genres.isLoading
              ? 'Carregando gêneros…'
              : genres.error
                ? 'Não foi possível carregar os gêneros.'
                : null
          }
          onSelect={key => {
            const genre = genres.data?.find(g => g.id === key);
            update({ genreId: key || null, genreName: genre?.name ?? null });
            closeMenu();
          }}
        />
      ) : null}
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
  controls: { flexDirection: 'row', alignItems: 'center', marginBottom: spacing.sm, marginLeft: -2 },
  pillOuter: { marginRight: spacing.sm },
  pill: { paddingVertical: 6, paddingHorizontal: spacing.md },
  searchInput: {
    width: 260,
    height: 34,
    marginRight: spacing.sm,
    borderRadius: radius.button,
    backgroundColor: colors.surfaceAlt,
    color: colors.text,
    fontSize: font.body,
    paddingHorizontal: spacing.md,
  },
  // A grade sangra para a esquerda na mesma medida da folga, para a primeira
  // coluna continuar alinhada com o titulo.
  guide: { flex: 1, marginHorizontal: -FOCUS_ROOM },
  gridContent: { paddingHorizontal: FOCUS_ROOM, paddingTop: FOCUS_ROOM, paddingBottom: spacing.xl },
  cell: { marginBottom: spacing.sm },
  dim: { color: colors.textDim, fontSize: font.body, marginBottom: spacing.sm },
  error: { color: colors.danger, fontSize: font.body, marginBottom: spacing.sm },
});
