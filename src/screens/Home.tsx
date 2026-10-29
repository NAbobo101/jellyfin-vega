import React, {memo, useCallback, useEffect, useRef, useState} from 'react';
import {Image, ScrollView, StyleSheet, Text, View} from 'react-native';
import {useNavigation} from '@amazon-devices/react-navigation__native';
import {useQueries, useQuery} from '@tanstack/react-query';
import type {BaseItemDto} from '@jellyfin/sdk/lib/generated-client/models';

import {images} from '../assets';
import {backdropUrl} from '../api/images';
import {
  episodeCode,
  fetchFavorites,
  fetchLatest,
  fetchNextUp,
  fetchResume,
  fetchViews,
  metaParts,
} from '../api/library';
import {Backdrop} from '../components/Backdrop';
import {Fade} from '../components/Fade';
import {Focusable} from '../components/Focusable';
import {shapeForLibrary} from '../components/Poster';
import {Row} from '../components/Row';
import {say, sayMem} from '../debug/log';
import {createFocusBus, useSettledItem, type FocusBus} from '../hooks/focusBus';
import {FocusScope, useFocusMemory} from '../hooks/useFocusMemory';
import type {Nav} from '../navigation';
import {useSession} from '../store/session';
import {colors, font, spacing} from '../theme';

/** Tempo que o foco precisa ficar parado para o destaque trocar. */
const HERO_SETTLE_MS = 350;
/** Onde comeca a area das linhas. O destaque ocupa tudo acima. */
const ROWS_TOP = 196;

/** Bibliotecas que ganham linha de "adicionados recentemente" (homevideos = Esportes). */
const LATEST_TYPES = new Set(['movies', 'tvshows', 'homevideos']);

type Props = {onLogout: () => void};

export const Home = ({onLogout}: Props) => {
  const navigation = useNavigation<Nav>();
  const userName = useSession((s) => s.userName);
  const userId = useSession((s) => s.userId)!;
  const bus = useRef(createFocusBus()).current;

  const focusScope = useFocusMemory('home');

  const views = useQuery({queryKey: ['views'], queryFn: fetchViews});
  const resume = useQuery({
    queryKey: ['resume', userId],
    queryFn: () => fetchResume(userId),
  });
  const nextUp = useQuery({
    queryKey: ['nextUp', userId],
    queryFn: () => fetchNextUp(userId),
  });
  // Fora do "pronta": a Home nao espera os favoritos para aparecer.
  const favorites = useQuery({
    queryKey: ['favorites', userId],
    queryFn: () => fetchFavorites(userId),
  });

  const latestViews = (views.data ?? []).filter((v) =>
    LATEST_TYPES.has(v.CollectionType ?? ''),
  );
  const latest = useQueries({
    queries: latestViews.map((view) => ({
      queryKey: ['latest', userId, view.Id],
      queryFn: () => fetchLatest(userId, view.Id!),
    })),
  });

  // --- encaixe das linhas -------------------------------------------------------
  // A linha focada sobe sempre para o mesmo lugar, logo abaixo do destaque. Sem
  // isso, a rolagem automatica so garante que o cartao apareca "em algum lugar":
  // a linha seguinte ficava fora da tela e o direcional para baixo nao achava
  // para onde ir. Com a linha encaixada no topo, a proxima sempre aparece embaixo.
  //
  // A posicao e medida NA HORA do encaixe, nao guardada do onLayout: as linhas
  // chegam em momentos diferentes, e uma posicao medida antes de a linha de cima
  // carregar fica velha (no simulador o onLayout nem dispara quando a linha so
  // muda de lugar - medido: "proximos episodios" encaixava em y=33).
  const scrollRef = useRef<ScrollView>(null);
  const contentRef = useRef<View>(null);
  const rowRefs = useRef(new Map<string, View | null>());
  const currentRow = useRef<string | null>(null);

  // O foco inicial preferido vale so para a PRIMEIRA entrada na tela. Medido na
  // TV: com `hasTVPreferredFocus` ainda ligado, ao voltar de uma biblioteca o
  // Vega devolvia o foco ao primeiro cartao da Home, por cima da restauracao.
  const [initialFocusDone, setInitialFocusDone] = useState(false);

  const snapTo = useCallback((key: string) => {
    setInitialFocusDone(true);
    if (currentRow.current === key) return;
    currentRow.current = key;
    const node = rowRefs.current.get(key);
    const content = contentRef.current;
    if (!node || !content) return;
    node.measureLayout(
      content as any,
      (_x, y) => {
        say(`home: encaixa linha ${key} em y=${Math.round(y)}`);
        scrollRef.current?.scrollTo({y, animated: true});
      },
      () => say(`home: falha ao medir a linha ${key}`),
    );
  }, []);

  const rowRef = (key: string) => (node: View | null) => {
    rowRefs.current.set(key, node);
  };

  const openItem = useCallback(
    (item: BaseItemDto) => {
      if (!item.Id) return;
      say(`Home -> Details: ${item.Name} (${item.Id}) tipo=${item.Type}`);
      navigation.navigate('Details', {id: item.Id});
    },
    [navigation],
  );

  const openView = useCallback(
    (view: BaseItemDto) => {
      say(`Home -> Library: ${view.Name} (${view.Id})`);
      navigation.navigate('Library', {
        id: view.Id!,
        name: view.Name ?? '',
        collectionType: view.CollectionType,
      });
    },
    [navigation],
  );

  const loading = views.isLoading || resume.isLoading || nextUp.isLoading;
  const error = views.error ?? resume.error ?? nextUp.error;

  // Medida para os testes: da montagem ate as tres primeiras listas chegarem.
  const mountedAt = useRef(Date.now());
  const readyLogged = useRef(false);
  useEffect(() => {
    if (loading || readyLogged.current) return;
    readyLogged.current = true;
    say(`Home pronta em ${Date.now() - mountedAt.current} ms`);
    sayMem('Home');
  }, [loading]);

  const resumeItems = resume.data ?? [];
  const nextUpItems = nextUp.data ?? [];
  const latestRows = latestViews.map((view, i) => ({
    view,
    items: latest[i]?.data ?? [],
  }));

  // Exatamente um elemento inicia com foco: o primeiro cartao da primeira linha
  // que tiver conteudo. Dois competindo causam flicker. E so depois de as duas
  // primeiras linhas carregarem: decidir antes fazia o foco nascer em "Proximos"
  // e pular para "Continuar" quando este chegava (medido na TV).
  const settled = !resume.isLoading && !nextUp.isLoading;
  const firstRow =
    !settled || initialFocusDone
      ? null
      : resumeItems.length > 0
      ? 'resume'
      : nextUpItems.length > 0
      ? 'nextUp'
      : 'views';

  // Antes de o usuario mexer, o destaque mostra o item que ja nasce focado.
  const initialHero =
    resumeItems[0] ??
    nextUpItems[0] ??
    latestRows.find((r) => r.items.length)?.items[0];

  return (
    <FocusScope.Provider value={focusScope}>
      <View style={styles.screen}>
        <Hero bus={bus} fallback={initialHero} />

        <View style={styles.header} pointerEvents="box-none">
          <Image
            source={images.logo}
            style={styles.logo}
            resizeMode="contain"
          />
          <View style={styles.headerRight}>
            <Text style={styles.user}>{userName}</Text>
            {/* O foco no cabecalho vai ao log: os testes automaticos so apertam OK
                depois de ler qual botao esta focado - "Sair" desloga. */}
            <Focusable
              label="Buscar"
              icon="search"
              variant="ghost"
              onFocus={() => say('home: foco no cabecalho Buscar')}
              onPress={() => navigation.navigate('Search')}
            />
            <Focusable
              label="Configurações"
              icon="settings"
              variant="ghost"
              onFocus={() => say('home: foco no cabecalho Configuracoes')}
              onPress={() => navigation.navigate('Settings')}
            />
            <Focusable
              label="Sair"
              icon="logout"
              variant="ghost"
              onFocus={() => say('home: foco no cabecalho Sair')}
              onPress={onLogout}
            />
          </View>
        </View>

        <ScrollView
          ref={scrollRef}
          style={styles.rows}
          contentContainerStyle={styles.rowsContent}
          showsVerticalScrollIndicator={false}>
          {/* Referencia para medir as linhas: as posicoes saem relativas a este View. */}
          <View ref={contentRef}>
            {error ? (
              <Text style={styles.error}>
                {String((error as Error).message)}
              </Text>
            ) : null}
            {loading ? <Text style={styles.dim}>Carregando…</Text> : null}

            <View ref={rowRef('resume')}>
              <Row
                title="Continuar assistindo"
                items={resumeItems}
                shape="landscape"
                rowKey="resume"
                onRowFocus={snapTo}
                onSelect={openItem}
                onItemFocus={bus.publish}
                preferFocus={firstRow === 'resume'}
              />
            </View>
            <View ref={rowRef('nextUp')}>
              <Row
                title="Próximos episódios"
                items={nextUpItems}
                shape="landscape"
                rowKey="nextUp"
                onRowFocus={snapTo}
                onSelect={openItem}
                onItemFocus={bus.publish}
                preferFocus={firstRow === 'nextUp'}
              />
            </View>
            {/* Paisagem: mistura filmes, series, episodios e videos de Esportes. */}
            <View ref={rowRef('favorites')}>
              <Row
                title="Favoritos"
                items={favorites.data ?? []}
                shape="landscape"
                rowKey="favorites"
                onRowFocus={snapTo}
                onSelect={openItem}
                onItemFocus={bus.publish}
              />
            </View>
            <View ref={rowRef('views')}>
              <Row
                title="Bibliotecas"
                items={views.data ?? []}
                shape="landscape"
                rowKey="views"
                onRowFocus={snapTo}
                onSelect={openView}
                preferFocus={firstRow === 'views'}
              />
            </View>
            {latestRows.map(({view, items}) => (
              <View key={view.Id} ref={rowRef(`latest:${view.Id}`)}>
                <Row
                  title={`Adicionados em ${view.Name}`}
                  items={items}
                  shape={shapeForLibrary(view.CollectionType)}
                  rowKey={`latest:${view.Id}`}
                  onRowFocus={snapTo}
                  onSelect={openItem}
                  onItemFocus={bus.publish}
                />
              </View>
            ))}
          </View>
        </ScrollView>
      </View>
    </FocusScope.Provider>
  );
};

/**
 * Destaque do topo: backdrop do item focado, titulo, metadados e sinopse.
 * Componente proprio, inscrito no canal de foco, para so ele re-renderizar a
 * cada passo do direcional.
 */
const Hero = memo(
  ({bus, fallback}: {bus: FocusBus; fallback?: BaseItemDto}) => {
    const item = useSettledItem(bus, HERO_SETTLE_MS, fallback);
    if (!item) return null;

    const meta = metaParts(item).join('   ·   ');
    const isEpisode = item.Type === 'Episode';
    const title = isEpisode
      ? [episodeCode(item), item.Name].filter(Boolean).join(' · ')
      : item.Name;

    return (
      <>
        <Backdrop uri={backdropUrl(item)} style={styles.backdrop} />
        {/* Escurece a faixa do cabecalho: o nome do usuario sumia sobre backdrops claros. */}
        <Fade
          edge="top"
          color={colors.background}
          strength={0.85}
          steps={16}
          style={styles.headerScrim}
        />
        <View style={styles.hero} pointerEvents="none">
          {isEpisode && item.SeriesName ? (
            <Text style={styles.heroKicker} numberOfLines={1}>
              {item.SeriesName}
            </Text>
          ) : null}
          <Text style={styles.heroTitle} numberOfLines={1}>
            {title}
          </Text>
          {meta ? <Text style={styles.heroMeta}>{meta}</Text> : null}
          {item.Overview ? (
            <Text style={styles.heroOverview} numberOfLines={2}>
              {item.Overview}
            </Text>
          ) : null}
        </View>
      </>
    );
  },
);

const styles = StyleSheet.create({
  screen: {flex: 1, backgroundColor: colors.background},
  backdrop: {top: 0, right: 0, width: '68%', height: 330},
  headerScrim: {top: 0, left: 0, right: 0, height: 90},
  header: {
    position: 'absolute',
    top: spacing.lg,
    left: spacing.xl,
    right: spacing.xl,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    zIndex: 2,
  },
  logo: {width: 110, height: 31},
  headerRight: {flexDirection: 'row', alignItems: 'center'},
  user: {
    color: colors.text,
    fontSize: font.small,
    // Folga para o botao vizinho crescer no foco sem encostar no nome.
    marginRight: spacing.md,
    opacity: 0.8,
  },
  hero: {
    position: 'absolute',
    top: 70,
    left: spacing.xl,
    width: '54%',
  },
  heroKicker: {
    color: colors.textDim,
    fontSize: font.small,
    fontWeight: '600',
    marginBottom: 2,
  },
  heroTitle: {
    color: colors.text,
    fontSize: font.display - 2,
    fontWeight: 'bold',
  },
  heroMeta: {
    color: colors.textDim,
    fontSize: font.small,
    marginTop: spacing.xs,
  },
  heroOverview: {
    color: colors.text,
    fontSize: font.small,
    lineHeight: 18,
    marginTop: spacing.sm,
    opacity: 0.85,
  },
  rows: {flex: 1, marginTop: ROWS_TOP},
  // Folga embaixo para a ULTIMA linha tambem conseguir subir ate o topo.
  rowsContent: {paddingHorizontal: spacing.xl, paddingBottom: 260},
  dim: {color: colors.textDim, fontSize: font.body, marginBottom: spacing.md},
  error: {color: colors.danger, fontSize: font.body, marginBottom: spacing.md},
});
