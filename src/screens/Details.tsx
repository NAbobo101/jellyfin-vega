import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Image, ScrollView, StyleSheet, Text, View } from 'react-native';
import { TVFocusGuideView } from '@amazon-devices/react-native-kepler';
import { useNavigation, useRoute } from '@amazon-devices/react-navigation__native';
import { useQuery } from '@tanstack/react-query';
import { BaseItemKind } from '@jellyfin/sdk/lib/generated-client/models';
import type { BaseItemDto } from '@jellyfin/sdk/lib/generated-client/models';

import { backdropUrl } from '../api/images';
import {
  displayLabel,
  fetchEpisodes,
  fetchItem,
  fetchSeasons,
  ticksToMinutes,
  watchedFraction,
} from '../api/library';
import { Focusable } from '../components/Focusable';
import { Row } from '../components/Row';
import { say } from '../debug/log';
import type { Nav, ScreenRoute } from '../navigation';
import { useSession } from '../store/session';
import { colors, font, spacing } from '../theme';

export const Details = () => {
  const [notice, setNotice] = useState<string | null>(null);
  const navigation = useNavigation<Nav>();
  const { params } = useRoute<ScreenRoute<'Details'>>();
  const userId = useSession(s => s.userId)!;

  const item = useQuery({
    queryKey: ['item', params.id],
    queryFn: () => fetchItem(params.id, userId),
  });

  const itemRef = useRef<BaseItemDto | null>(null);
  itemRef.current = item.data ?? null;

  useEffect(() => {
    say(`tela Details: id=${params.id}`);
  }, [params.id]);

  useEffect(() => {
    if (item.data) say(`Details carregado: ${item.data.Name} tipo=${item.data.Type}`);
  }, [item.data]);

  const isSeries = item.data?.Type === BaseItemKind.Series;

  // Pastas, temporadas e series nao tem stream proprio: pedir PlaybackInfo para
  // elas devolve HTTP 500. Só oferecer reproducao para o que de fato toca.
  const PLAYABLE: readonly BaseItemKind[] = [
    BaseItemKind.Movie,
    BaseItemKind.Episode,
    BaseItemKind.Video,
    BaseItemKind.MusicVideo,
    BaseItemKind.Trailer,
  ];
  const isPlayable = item.data?.Type ? PLAYABLE.includes(item.data.Type) : false;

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
    queryFn: () => fetchEpisodes({ seriesId: params.id, seasonId: activeSeasonId!, userId }),
    enabled: Boolean(activeSeasonId),
  });

  const openItem = useCallback(
    (next: BaseItemDto) => {
      if (next.Id) navigation.push('Details', { id: next.Id });
    },
    [navigation],
  );

  if (item.isLoading) {
    return (
      <View style={styles.screen}>
        <Text style={styles.dim}>Carregando...</Text>
      </View>
    );
  }

  if (item.error || !item.data) {
    return (
      <View style={styles.screen}>
        <Text style={styles.error}>
          {item.error ? String((item.error as Error).message) : 'Item nao encontrado'}
        </Text>
      </View>
    );
  }

  const data = item.data;
  const backdrop = backdropUrl(data);
  const minutes = ticksToMinutes(data.RunTimeTicks);
  const progress = watchedFraction(data);
  const resumable = progress > 0 && progress < 0.95;

  const meta = [
    data.ProductionYear ? String(data.ProductionYear) : null,
    minutes ? `${minutes} min` : null,
    data.OfficialRating,
    data.Genres?.slice(0, 3).join(', ') || null,
  ]
    .filter(Boolean)
    .join('  ·  ');

  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.content}>
      {backdrop ? <Image source={{ uri: backdrop }} style={styles.backdrop} resizeMode="cover" /> : null}

      <Text style={styles.title}>{displayLabel(data)}</Text>
      {meta ? <Text style={styles.meta}>{meta}</Text> : null}

      {isPlayable ? (
        <TVFocusGuideView autoFocus trapFocusRight style={styles.actions}>
          <Focusable
            label={resumable ? `Retomar (${Math.round(progress * 100)}%)` : 'Assistir'}
            hasTVPreferredFocus
            onPress={() => navigation.navigate('Player', { id: params.id, resume: true })}
          />
          {resumable ? (
            <Focusable
              label="Do inicio"
              variant="ghost"
              onPress={() => navigation.navigate('Player', { id: params.id, resume: false })}
              style={styles.spaced}
            />
          ) : null}
        </TVFocusGuideView>
      ) : null}

      {notice ? <Text style={styles.notice}>{notice}</Text> : null}

      {data.Overview ? <Text style={styles.overview}>{data.Overview}</Text> : null}

      {data.People?.length ? (
        <Text style={styles.cast}>
          Elenco: {data.People.slice(0, 6).map(p => p.Name).filter(Boolean).join(', ')}
        </Text>
      ) : null}

      {isSeries ? (
        <View style={styles.episodes}>
          {seasons.isLoading ? <Text style={styles.dimInline}>Carregando temporadas...</Text> : null}

          {(seasons.data?.length ?? 0) > 1 ? (
            <TVFocusGuideView autoFocus trapFocusRight style={styles.seasonRow}>
              {seasons.data!.map(season => (
                <Focusable
                  key={season.Id}
                  label={season.Name ?? 'Temporada'}
                  variant={season.Id === activeSeasonId ? 'primary' : 'ghost'}
                  onPress={() => setSeasonId(season.Id ?? null)}
                  style={styles.seasonButton}
                />
              ))}
            </TVFocusGuideView>
          ) : null}

          {episodes.isLoading ? (
            <Text style={styles.dimInline}>Carregando episodios...</Text>
          ) : episodes.data?.length ? (
            <Row
              title={
                seasons.data?.find(x => x.Id === activeSeasonId)?.Name ?? 'Episodios'
              }
              items={episodes.data}
              onSelect={openItem}
            />
          ) : (
            <Text style={styles.dimInline}>Nenhum episodio nesta temporada.</Text>
          )}
        </View>
      ) : null}
    </ScrollView>
  );
};

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  content: { paddingHorizontal: spacing.xl, paddingVertical: spacing.lg },
  backdrop: {
    width: '100%',
    height: 220,
    borderRadius: 8,
    marginBottom: spacing.md,
    backgroundColor: colors.surface,
  },
  title: { color: colors.text, fontSize: font.title, fontWeight: 'bold' },
  meta: { color: colors.textDim, fontSize: font.body, marginTop: spacing.xs },
  actions: { flexDirection: 'row', alignItems: 'center', marginTop: spacing.md },
  spaced: { marginLeft: spacing.md },
  overview: {
    color: colors.text,
    fontSize: font.body,
    lineHeight: 26,
    marginTop: spacing.md,
  },
  cast: { color: colors.textDim, fontSize: font.small, marginTop: spacing.sm },
  notice: { color: colors.ok, fontSize: font.body, marginTop: spacing.sm },
  episodes: { marginTop: spacing.lg },
  seasonRow: { flexDirection: 'row', flexWrap: 'wrap', marginBottom: spacing.md },
  seasonButton: { marginRight: spacing.sm, marginBottom: spacing.sm },
  dimInline: { color: colors.textDim, fontSize: font.body, marginBottom: spacing.sm },
  dim: { color: colors.textDim, fontSize: font.body, padding: spacing.xl },
  error: { color: colors.danger, fontSize: font.body, padding: spacing.xl },
});
