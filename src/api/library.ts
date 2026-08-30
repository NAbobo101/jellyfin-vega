import { getItemsApi } from '@jellyfin/sdk/lib/utils/api/items-api';
import { getTvShowsApi } from '@jellyfin/sdk/lib/utils/api/tv-shows-api';
import { getUserLibraryApi } from '@jellyfin/sdk/lib/utils/api/user-library-api';
import { getUserViewsApi } from '@jellyfin/sdk/lib/utils/api/user-views-api';
import {
  BaseItemKind,
  ImageType,
  ItemFields,
  ItemSortBy,
  SortOrder,
} from '@jellyfin/sdk/lib/generated-client/models';
import type { BaseItemDto } from '@jellyfin/sdk/lib/generated-client/models';

import { getApi } from './client';

// Campos e limites enxutos de proposito: cada campo extra e JSON que o Stick HD
// precisa baixar e parsear. `imageTypeLimit: 1` impede o servidor de enumerar
// variantes de imagem que nao vamos usar.
const LIST_FIELDS = [ItemFields.PrimaryImageAspectRatio];
const LIST_IMAGES = [ImageType.Primary, ImageType.Thumb, ImageType.Backdrop];

export const PAGE_SIZE = 36;

export const fetchViews = async (): Promise<BaseItemDto[]> => {
  const { data } = await getUserViewsApi(getApi()).getUserViews();
  return data.Items ?? [];
};

/**
 * A pasta de uma biblioteca costuma conter tipos extras (temporadas, episodios
 * soltos). Filtrar pelo tipo derivado do CollectionType evita lixo na grade.
 */
export const itemTypesFor = (collectionType?: string | null): BaseItemKind[] | undefined => {
  switch (collectionType) {
    case 'movies':
      return [BaseItemKind.Movie];
    case 'tvshows':
      return [BaseItemKind.Series];
    case 'boxsets':
      return [BaseItemKind.BoxSet];
    default:
      return undefined;
  }
};

export const fetchLibraryItems = async (params: {
  userId: string;
  parentId: string;
  collectionType?: string | null;
  startIndex: number;
}): Promise<{ items: BaseItemDto[]; total: number }> => {
  const { data } = await getItemsApi(getApi()).getItems({
    userId: params.userId,
    parentId: params.parentId,
    includeItemTypes: itemTypesFor(params.collectionType),
    recursive: true,
    startIndex: params.startIndex,
    limit: PAGE_SIZE,
    sortBy: [ItemSortBy.SortName],
    sortOrder: [SortOrder.Ascending],
    fields: LIST_FIELDS,
    imageTypeLimit: 1,
    enableImageTypes: LIST_IMAGES,
  });
  return { items: data.Items ?? [], total: data.TotalRecordCount ?? 0 };
};

/** "Continuar assistindo". */
export const fetchResume = async (userId: string): Promise<BaseItemDto[]> => {
  const { data } = await getItemsApi(getApi()).getResumeItems({
    userId,
    limit: 12,
    includeItemTypes: [BaseItemKind.Movie, BaseItemKind.Episode],
    fields: LIST_FIELDS,
    imageTypeLimit: 1,
    enableImageTypes: LIST_IMAGES,
  });
  return data.Items ?? [];
};

/** Proximo episodio das series em andamento. `enableResumable: false` evita duplicar o resume. */
export const fetchNextUp = async (userId: string): Promise<BaseItemDto[]> => {
  const { data } = await getTvShowsApi(getApi()).getNextUp({
    userId,
    limit: 12,
    enableResumable: false,
    fields: LIST_FIELDS,
    imageTypeLimit: 1,
    enableImageTypes: LIST_IMAGES,
  });
  return data.Items ?? [];
};

/**
 * Detalhe completo. `getUserLibraryApi.getItem` nao aceita `fields`, mas devolve
 * o conjunto padrao do servidor, que ja inclui overview, generos, pessoas,
 * MediaSources e UserData - tudo o que a tela de detalhes precisa.
 */
export const fetchItem = async (itemId: string, userId: string): Promise<BaseItemDto> => {
  const { data } = await getUserLibraryApi(getApi()).getItem({ itemId, userId });
  return data;
};

export const fetchSeasons = async (seriesId: string, userId: string): Promise<BaseItemDto[]> => {
  const { data } = await getTvShowsApi(getApi()).getSeasons({ seriesId, userId });
  return data.Items ?? [];
};

export const fetchEpisodes = async (params: {
  seriesId: string;
  seasonId: string;
  userId: string;
}): Promise<BaseItemDto[]> => {
  const { data } = await getTvShowsApi(getApi()).getEpisodes({
    seriesId: params.seriesId,
    seasonId: params.seasonId,
    userId: params.userId,
    fields: LIST_FIELDS,
    imageTypeLimit: 1,
    enableImageTypes: LIST_IMAGES,
  });
  return data.Items ?? [];
};

// --- helpers de apresentacao ---------------------------------------------------

export const ticksToMinutes = (ticks?: number | null): number | null =>
  ticks ? Math.round(ticks / 10_000_000 / 60) : null;

/** 0..1 do quanto ja foi assistido, para a barrinha no poster. */
export const watchedFraction = (item: BaseItemDto): number => {
  const pct = item.UserData?.PlayedPercentage;
  if (typeof pct === 'number') return Math.max(0, Math.min(1, pct / 100));
  const position = item.UserData?.PlaybackPositionTicks ?? 0;
  const total = item.RunTimeTicks ?? 0;
  if (!position || !total) return 0;
  return Math.max(0, Math.min(1, position / total));
};

/** Rotulo curto: episodios ganham "S1E4 · Titulo", o resto usa o nome. */
export const displayLabel = (item: BaseItemDto): string => {
  if (item.Type === BaseItemKind.Episode) {
    const s = item.ParentIndexNumber;
    const e = item.IndexNumber;
    const code = s != null && e != null ? `S${s}E${e}` : null;
    const series = item.SeriesName;
    return [series, code, item.Name].filter(Boolean).join(' · ');
  }
  return item.Name ?? 'Sem titulo';
};
