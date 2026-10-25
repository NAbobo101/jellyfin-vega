import { getMediaSegmentsApi } from '@jellyfin/sdk/lib/utils/api/media-segments-api';
import { getPlaystateApi } from '@jellyfin/sdk/lib/utils/api/playstate-api';
import { getTvShowsApi } from '@jellyfin/sdk/lib/utils/api/tv-shows-api';
import { getUserApi } from '@jellyfin/sdk/lib/utils/api/user-api';
import { ItemFields, MediaSegmentType } from '@jellyfin/sdk/lib/generated-client/models';
import type { BaseItemDto } from '@jellyfin/sdk/lib/generated-client/models';

import { getApi } from './client';
import { describeSegments, toSegments, type Segment } from '../player/segments';
import { say } from '../debug/log';

/** Pedidos pequenos: nada aqui pode segurar o comeco do play. */
const SEGMENTS_TIMEOUT_MS = 10_000;

const SEGMENT_TYPES = [
  MediaSegmentType.Intro,
  MediaSegmentType.Outro,
  MediaSegmentType.Recap,
  MediaSegmentType.Preview,
];

/**
 * Trechos do item (rota nativa do 10.11, nunca as do plugin). Lista vazia e o
 * normal em muitos itens - todo o catalogo sob demanda, por exemplo - e nao e
 * erro. Falha vira lista vazia tambem: sem nova tentativa, sem botao.
 */
export const fetchSegments = async (itemId: string): Promise<Segment[]> => {
  const t0 = Date.now();
  try {
    const { data } = await getMediaSegmentsApi(getApi()).getItemSegments(
      { itemId, includeSegmentTypes: SEGMENT_TYPES },
      { timeout: SEGMENTS_TIMEOUT_MS },
    );
    const segments = toSegments(data.Items ?? []);
    say(`segmentos: ${describeSegments(segments)} (${Date.now() - t0} ms)`);
    return segments;
  } catch (err: any) {
    say(`segmentos: falha (HTTP ${err?.response?.status ?? '-'}), seguindo sem`);
    return [];
  }
};

/**
 * O episodio seguinte ao atual: a lista comeca NO atual, entao o proximo e o
 * segundo. So metadados - nada aqui toca no stream do proximo.
 */
export const fetchNextEpisode = async (params: {
  seriesId: string;
  itemId: string;
  userId: string;
}): Promise<BaseItemDto | null> => {
  const { data } = await getTvShowsApi(getApi()).getEpisodes(
    {
      seriesId: params.seriesId,
      userId: params.userId,
      startItemId: params.itemId,
      limit: 2,
      fields: [ItemFields.Overview],
    },
    { timeout: SEGMENTS_TIMEOUT_MS },
  );
  const items = data.Items ?? [];
  // Se a lista nao comecar no atual, nao ha como saber qual e o proximo.
  if (items[0]?.Id !== params.itemId) return null;
  return items[1] ?? null;
};

/** Preferencia do PROPRIO usuario no servidor (vale em todos os clientes). */
export const fetchAutoplay = async (): Promise<boolean> => {
  const { data } = await getUserApi(getApi()).getCurrentUser({ timeout: SEGMENTS_TIMEOUT_MS });
  return data.Configuration?.EnableNextEpisodeAutoPlay === true;
};

/**
 * Marca como assistido. Sem isso, pular os creditos para o proximo deixa o
 * episodio "em andamento" e o "Proximo" do servidor aponta para ele de novo.
 */
export const markPlayed = async (itemId: string, userId: string): Promise<void> => {
  await getPlaystateApi(getApi()).markPlayedItem({ itemId, userId });
};
