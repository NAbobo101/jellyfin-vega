import React, {memo, useCallback, useEffect, useRef, useState} from 'react';
import {Image, ScrollView, StyleSheet, Text, View} from 'react-native';
import {TVFocusGuideView} from '@amazon-devices/react-native-kepler';
import {
  useNavigation,
  useRoute,
} from '@amazon-devices/react-navigation__native';
import {useQuery, useQueryClient} from '@tanstack/react-query';
import {BaseItemKind} from '@jellyfin/sdk/lib/generated-client/models';
import type {BaseItemDto} from '@jellyfin/sdk/lib/generated-client/models';

import {backdropUrl, landscapeUrl, posterUrl} from '../api/images';
import {setFavorite, setPlayed} from '../api/userData';
import {
  episodeCode,
  fetchEpisodes,
  fetchItem,
  fetchSeasons,
  fetchSeriesNextUp,
  metaParts,
  watchedFraction,
} from '../api/library';
import {Backdrop} from '../components/Backdrop';
import {Focusable} from '../components/Focusable';
import {Row} from '../components/Row';
import {say, sayMem} from '../debug/log';
import {createFocusBus, useSettledItem, type FocusBus} from '../hooks/focusBus';
import {FocusScope, useFocusMemory} from '../hooks/useFocusMemory';
import {useSeriesCompletion} from '../hooks/useSeriesCompletion';
import type {Nav, ScreenRoute} from '../navigation';
import {useSession} from '../store/session';
import {colors, font, radius, spacing} from '../theme';

// Pastas, temporadas e series nao tem stream proprio: pedir PlaybackInfo para
// elas devolve HTTP 500. So oferecer reproducao para o que de fato toca.
const PLAYABLE: readonly BaseItemKind[] = [
  BaseItemKind.Movie,
  BaseItemKind.Episode,
  BaseItemKind.Video,
  BaseItemKind.MusicVideo,
  BaseItemKind.Trailer,
];

/** Listas que mostram assistido/favorito e precisam reler depois de uma troca. */
const USER_DATA_LISTS = [
  'resume',
  'nextUp',
  'seriesNextUp',
  'episodes',
  'latest',
  'favorites',
  'library',
  'search',
];

export const Details = () => {
  const navigation = useNavigation<Nav>();
  const {params} = useRoute<ScreenRoute<'Details'>>();
  const userId = useSession((s) => s.userId)!;
  const episodeBus = useRef(createFocusBus()).current;

  // Ao voltar do Player (ou de um episodio), o foco precisa voltar para onde
  // estava; sem isso nada fica focado e o controle para de responder.
  const focusScope = useFocusMemory('detalhes');

  const item = useQuery({
    queryKey: ['item', params.id],
    queryFn: () => fetchItem(params.id, userId),
  });

  useEffect(() => {
    say(`tela Details: id=${params.id}`);
    sayMem('Details');
  }, [params.id]);

  useEffect(() => {
    if (item.data)
      say(`Details carregado: ${item.data.Name} tipo=${item.data.Type}`);
  }, [item.data]);

  const isSeries = item.data?.Type === BaseItemKind.Series;
  const isPlayable = item.data?.Type
    ? PLAYABLE.includes(item.data.Type)
    : false;

  const seasons = useQuery({
    queryKey: ['seasons', params.id],
    queryFn: () => fetchSeasons(params.id, userId),
    enabled: isSeries,
  });

  // Temporada escolhida. Comeca indefinida e assume a primeira quando a query
  // resolve - antes disso a tela mostra "carregando", nao o vazio.
  const [seasonId, setSeasonId] = useState<string | null>(null);
  const activeSeasonId = seasonId ?? seasons.data?.[0]?.Id ?? null;

  const episodes = useQuery({
    queryKey: ['episodes', params.id, activeSeasonId],
    queryFn: () =>
      fetchEpisodes({seriesId: params.id, seasonId: activeSeasonId!, userId}),
    enabled: Boolean(activeSeasonId),
  });

  // O botao "Assistir" da serie: o episodio em andamento ou o proximo nao visto.
  const seriesNext = useQuery({
    queryKey: ['seriesNextUp', userId, params.id],
    queryFn: () => fetchSeriesNextUp(userId, params.id),
    enabled: isSeries,
  });

  // Serie do catalogo sob demanda: pede ao servidor os episodios que faltam.
  const newEpisodes = useSeriesCompletion(item.data, userId);

  const openItem = useCallback(
    (next: BaseItemDto) => {
      if (next.Id) navigation.push('Details', {id: next.Id});
    },
    [navigation],
  );

  // --- assistido e favorito -------------------------------------------------------
  // A resposta do servidor ja traz o UserData novo: a tela se atualiza com ele sem
  // reler o item. As listas que mostram o item (Home, biblioteca, temporada) sao
  // invalidadas: a Home, montada embaixo na pilha, rele na hora.
  const queryClient = useQueryClient();
  const userDataBusy = useRef(false);
  const toggleUserData = useCallback(
    async (kind: 'played' | 'favorite') => {
      const current = queryClient.getQueryData<BaseItemDto>(['item', params.id]);
      if (!current || userDataBusy.current) return;
      userDataBusy.current = true;
      try {
        const data =
          kind === 'played'
            ? await setPlayed(params.id, userId, !current.UserData?.Played)
            : await setFavorite(
                params.id,
                userId,
                !current.UserData?.IsFavorite,
              );
        queryClient.setQueryData<BaseItemDto>(['item', params.id], (old) =>
          old ? {...old, UserData: {...old.UserData, ...data}} : old,
        );
        for (const key of USER_DATA_LISTS) {
          void queryClient.invalidateQueries({queryKey: [key]});
        }
      } catch (err: any) {
        say(
          `details: falha ao mudar ${kind} (HTTP ${
            err?.response?.status ?? '-'
          })`,
        );
      } finally {
        userDataBusy.current = false;
      }
    },
    [queryClient, params.id, userId],
  );

  // --- rolagem guiada pelo foco -------------------------------------------------
  // Duas "zonas": botoes em cima, episodios embaixo. Entrar nos episodios rola a
  // tela ate eles, com a sinopse do episodio focado inteira a vista; voltar aos
  // botoes rola de volta ao topo. Sem isso a sinopse ficava cortada no rodape,
  // e o controle nao tem como rolar sem mover o foco.
  const scrollRef = useRef<ScrollView>(null);
  const contentRef = useRef<View>(null);
  const episodesRef = useRef<View>(null);
  const zone = useRef<'top' | 'episodes'>('top');

  const showTop = useCallback(() => {
    if (zone.current === 'top') return;
    zone.current = 'top';
    scrollRef.current?.scrollTo({y: 0, animated: true});
  }, []);

  const showEpisodes = useCallback(() => {
    if (zone.current === 'episodes') return;
    zone.current = 'episodes';
    const node = episodesRef.current;
    const content = contentRef.current;
    if (!node || !content) return;
    node.measureLayout(
      content as any,
      (_x, y) =>
        scrollRef.current?.scrollTo({
          y: Math.max(0, y - spacing.md),
          animated: true,
        }),
      () => say('details: falha ao medir os episodios'),
    );
  }, []);

  if (item.isLoading) {
    return (
      <View style={styles.screen}>
        <Text style={styles.dim}>Carregando…</Text>
      </View>
    );
  }

  if (item.error || !item.data) {
    return (
      <View style={styles.screen}>
        <Text style={styles.error}>
          {item.error
            ? String((item.error as Error).message)
            : 'Item não encontrado'}
        </Text>
      </View>
    );
  }

  const data = item.data;
  const isEpisode = data.Type === BaseItemKind.Episode;
  // A imagem propria de um episodio e um quadro 16:9 do video: num quadro 2:3
  // ela sairia cortada pela metade.
  const poster = isEpisode ? landscapeUrl(data) : posterUrl(data);
  const progress = watchedFraction(data);
  const resumable = progress > 0 && progress < 0.95;
  const played = data.UserData?.Played === true;
  const favorite = data.UserData?.IsFavorite === true;

  // Acoes secundarias, so com icone; o rotulo aparece no foco. O foco vai ao log:
  // a bateria so aperta OK nelas depois de ler qual esta focada.
  const playedButton = (
    <Focusable
      compact
      icon="check"
      selected={played}
      label={played ? 'Desmarcar assistido' : 'Marcar como assistido'}
      onFocus={() => {
        showTop();
        say(`details: foco Assistido (${played ? 'sim' : 'nao'})`);
      }}
      onPress={() => void toggleUserData('played')}
      style={styles.spaced}
    />
  );
  const favoriteButton = (
    <Focusable
      compact
      icon={favorite ? 'favorite' : 'favoriteBorder'}
      selected={favorite}
      label={favorite ? 'Remover dos favoritos' : 'Adicionar aos favoritos'}
      onFocus={() => {
        showTop();
        say(`details: foco Favorito (${favorite ? 'sim' : 'nao'})`);
      }}
      onPress={() => void toggleUserData('favorite')}
      style={styles.spaced}
    />
  );

  const chips = metaParts(data);
  const genres = data.Genres?.slice(0, 3).join('  ·  ');
  const directors = data.People?.filter((p) => p.Type === 'Director')
    .map((p) => p.Name)
    .filter(Boolean);
  const cast = data.People?.filter((p) => p.Type === 'Actor')
    .slice(0, 5)
    .map((p) => p.Name)
    .filter(Boolean);

  // Serie: o proximo episodio pelo servidor; se ele nao tiver (nada visto ainda),
  // o primeiro episodio da primeira temporada.
  const onFirstSeason =
    activeSeasonId != null && activeSeasonId === seasons.data?.[0]?.Id;
  const seriesTarget =
    seriesNext.data ??
    (onFirstSeason ? episodes.data?.[0] : undefined) ??
    undefined;

  return (
    <FocusScope.Provider value={focusScope}>
      <View style={styles.screen}>
        <Backdrop uri={backdropUrl(data)} style={styles.backdrop} />
        {/* Backdrops claros deixavam a sinopse ilegivel: um veu leve por cima de tudo. */}
        <View style={styles.scrim} pointerEvents="none" />

        <ScrollView
          ref={scrollRef}
          style={styles.fill}
          contentContainerStyle={styles.content}
          showsVerticalScrollIndicator={false}>
          <View ref={contentRef}>
            <View style={styles.top}>
              <View
                style={[
                  styles.posterFrame,
                  isEpisode && styles.posterFrameWide,
                ]}>
                {poster ? (
                  <Image
                    source={{uri: poster}}
                    style={styles.poster}
                    resizeMode="cover"
                  />
                ) : null}
              </View>

              <View style={styles.info}>
                {isEpisode && data.SeriesName ? (
                  <Text style={styles.kicker} numberOfLines={1}>
                    {data.SeriesName}
                    {episodeCode(data) ? `  ·  ${episodeCode(data)}` : ''}
                  </Text>
                ) : null}
                <Text style={styles.title} numberOfLines={2}>
                  {data.Name}
                </Text>

                {chips.length || played ? (
                  <View style={styles.chips}>
                    {/* Borda e padding num View, nao no Text: no Vega o Text com borda
                    vira uma caixa alta que invade a linha de baixo (medido). */}
                    {chips.map((c) => (
                      <View key={c} style={styles.chip}>
                        <Text style={styles.chipText}>{c}</Text>
                      </View>
                    ))}
                    {played ? (
                      <View style={[styles.chip, styles.chipAccent]}>
                        <Text style={[styles.chipText, styles.chipTextAccent]}>
                          ✓ Assistido
                        </Text>
                      </View>
                    ) : null}
                  </View>
                ) : null}
                {genres ? <Text style={styles.genres}>{genres}</Text> : null}

                {isPlayable ? (
                  <TVFocusGuideView
                    autoFocus
                    trapFocusRight
                    style={styles.actions}>
                    <Focusable
                      label={
                        resumable
                          ? `Continuar · ${Math.round(progress * 100)}%`
                          : 'Assistir'
                      }
                      icon="play"
                      variant="primary"
                      hasTVPreferredFocus
                      onFocus={showTop}
                      onPress={() =>
                        navigation.navigate('Player', {
                          id: params.id,
                          resume: true,
                        })
                      }
                    />
                    {resumable ? (
                      <Focusable
                        label="Do início"
                        icon="replay"
                        onFocus={showTop}
                        onPress={() =>
                          navigation.navigate('Player', {
                            id: params.id,
                            resume: false,
                          })
                        }
                        style={styles.spaced}
                      />
                    ) : null}
                    {/* Do episodio para a serie inteira (outras temporadas). */}
                    {isEpisode && data.SeriesId ? (
                      <Focusable
                        label="Ver série"
                        icon="tv"
                        onFocus={showTop}
                        onPress={() =>
                          navigation.push('Details', {id: data.SeriesId!})
                        }
                        style={styles.spaced}
                      />
                    ) : null}
                    {playedButton}
                    {favoriteButton}
                  </TVFocusGuideView>
                ) : null}

                {isSeries && seriesTarget?.Id ? (
                  <TVFocusGuideView
                    autoFocus
                    trapFocusRight
                    style={styles.actions}>
                    <Focusable
                      label={`${
                        watchedFraction(seriesTarget) > 0
                          ? 'Continuar'
                          : 'Assistir'
                      } ${episodeCode(seriesTarget) ?? ''}`.trim()}
                      icon="play"
                      variant="primary"
                      hasTVPreferredFocus
                      onFocus={showTop}
                      onPress={() =>
                        navigation.navigate('Player', {
                          id: seriesTarget.Id!,
                          resume: true,
                        })
                      }
                    />
                    {/* Serie inteira como assistida fica de fora: muda dezenas de
                        episodios de uma vez. So o favorito. */}
                    {favoriteButton}
                  </TVFocusGuideView>
                ) : null}

                {data.Overview ? (
                  <Text
                    style={styles.overview}
                    numberOfLines={isSeries ? 3 : 5}>
                    {data.Overview}
                  </Text>
                ) : null}

                {directors?.length ? (
                  <Text style={styles.people} numberOfLines={1}>
                    <Text style={styles.peopleLabel}>Direção </Text>
                    {directors.join(', ')}
                  </Text>
                ) : null}
                {cast?.length ? (
                  <Text style={styles.people} numberOfLines={1}>
                    <Text style={styles.peopleLabel}>Elenco </Text>
                    {cast.join(', ')}
                  </Text>
                ) : null}
              </View>
            </View>

            {isSeries ? (
              <View ref={episodesRef} style={styles.episodes}>
                {seasons.isLoading ? (
                  <Text style={styles.dimInline}>Carregando temporadas…</Text>
                ) : null}

                {(seasons.data?.length ?? 0) > 1 ? (
                  <TVFocusGuideView
                    autoFocus
                    trapFocusRight
                    style={styles.seasonRow}>
                    {seasons.data!.map((season) => (
                      <Focusable
                        key={season.Id}
                        label={season.Name ?? 'Temporada'}
                        variant="tab"
                        selected={season.Id === activeSeasonId}
                        onFocus={showEpisodes}
                        onPress={() => setSeasonId(season.Id ?? null)}
                      />
                    ))}
                  </TVFocusGuideView>
                ) : null}

                {episodes.isLoading ? (
                  <Text style={styles.dimInline}>Carregando episódios…</Text>
                ) : episodes.data?.length ? (
                  <>
                    <Row
                      // Com abas, o nome da temporada ja esta na aba ativa: aqui vai a contagem.
                      title={
                        (seasons.data?.length ?? 0) > 1
                          ? `${episodes.data.length} ${
                              episodes.data.length === 1
                                ? 'episódio'
                                : 'episódios'
                            }`
                          : seasons.data?.find((x) => x.Id === activeSeasonId)
                              ?.Name ?? 'Episódios'
                      }
                      items={episodes.data}
                      shape="landscape"
                      context="season"
                      rowKey="episodes"
                      onRowFocus={showEpisodes}
                      onSelect={openItem}
                      onItemFocus={episodeBus.publish}
                      // Sem botao de serie (nada para tocar), o foco nasce no 1o episodio.
                      preferFocus={!seriesTarget?.Id}
                    />
                    <EpisodeSynopsis
                      bus={episodeBus}
                      fallback={episodes.data[0]}
                    />
                  </>
                ) : (
                  <Text style={styles.dimInline}>
                    Nenhum episódio nesta temporada.
                  </Text>
                )}
              </View>
            ) : null}
          </View>
        </ScrollView>

        {newEpisodes ? (
          <View style={styles.banner} pointerEvents="none">
            <Text style={styles.bannerText}>
              {newEpisodes === 1
                ? '1 episódio novo'
                : `${newEpisodes} episódios novos`}
            </Text>
          </View>
        ) : null}
      </View>
    </FocusScope.Provider>
  );
};

/** Sinopse do episodio focado, sob a linha. Inscrito no canal para nao re-renderizar a tela. */
const EpisodeSynopsis = memo(
  ({bus, fallback}: {bus: FocusBus; fallback?: BaseItemDto}) => {
    const episode = useSettledItem(bus, 200, fallback);
    if (!episode?.Overview) return null;
    return (
      <View style={styles.synopsis}>
        <Text style={styles.synopsisTitle} numberOfLines={1}>
          {episode.IndexNumber != null ? `${episode.IndexNumber}. ` : ''}
          {episode.Name}
        </Text>
        <Text style={styles.synopsisBody} numberOfLines={3}>
          {episode.Overview}
        </Text>
      </View>
    );
  },
);

const POSTER_W = 150;
const POSTER_H = 225;

const styles = StyleSheet.create({
  screen: {flex: 1, backgroundColor: colors.background},
  fill: {flex: 1},
  backdrop: {top: 0, right: 0, width: '72%', height: '90%'},
  scrim: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(16,16,16,0.35)',
  },
  content: {
    paddingHorizontal: spacing.xl,
    paddingTop: spacing.xl + spacing.sm,
    paddingBottom: spacing.xl,
  },
  top: {flexDirection: 'row', alignItems: 'flex-start'},
  posterFrame: {
    width: POSTER_W,
    height: POSTER_H,
    borderRadius: radius.card,
    overflow: 'hidden',
    backgroundColor: colors.surface,
    marginRight: spacing.xl,
  },
  posterFrameWide: {width: 240, height: 135},
  poster: {width: '100%', height: '100%'},
  info: {flex: 1, maxWidth: 480},
  kicker: {
    color: colors.textDim,
    fontSize: font.small,
    fontWeight: '600',
    marginBottom: 2,
  },
  title: {
    color: colors.text,
    fontSize: font.display,
    fontWeight: 'bold',
    lineHeight: 36,
  },
  chips: {flexDirection: 'row', flexWrap: 'wrap', marginTop: spacing.sm},
  chip: {
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.35)',
    borderRadius: 4,
    paddingHorizontal: 7,
    paddingVertical: 2,
    marginRight: spacing.sm,
    marginBottom: spacing.xs,
  },
  chipText: {
    color: colors.text,
    fontSize: font.tiny + 1,
    fontWeight: '600',
    lineHeight: 15,
  },
  chipAccent: {borderColor: colors.accent},
  chipTextAccent: {color: colors.accent},
  genres: {color: colors.textDim, fontSize: font.small, marginTop: 2},
  actions: {flexDirection: 'row', alignItems: 'center', marginTop: spacing.md},
  spaced: {marginLeft: spacing.md},
  overview: {
    color: colors.text,
    fontSize: font.small + 1,
    lineHeight: 20,
    marginTop: spacing.md,
    opacity: 0.9,
  },
  people: {
    color: colors.text,
    fontSize: font.small,
    marginTop: spacing.sm,
    opacity: 0.85,
  },
  peopleLabel: {color: colors.textDim, fontWeight: '600'},
  episodes: {marginTop: spacing.lg},
  seasonRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    marginBottom: spacing.sm,
    marginLeft: -spacing.md,
  },
  synopsis: {maxWidth: 620, marginTop: -spacing.xs},
  synopsisTitle: {color: colors.text, fontSize: font.body, fontWeight: '600'},
  synopsisBody: {
    color: colors.textDim,
    fontSize: font.small,
    lineHeight: 18,
    marginTop: 2,
  },
  dimInline: {
    color: colors.textDim,
    fontSize: font.body,
    marginBottom: spacing.sm,
  },
  dim: {color: colors.textDim, fontSize: font.body, padding: spacing.xl},
  error: {color: colors.danger, fontSize: font.body, padding: spacing.xl},
  banner: {
    position: 'absolute',
    top: spacing.lg,
    right: spacing.xl,
    borderRadius: radius.button,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    backgroundColor: colors.accent,
  },
  bannerText: {color: '#ffffff', fontSize: font.body, fontWeight: '600'},
});
