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
// As linhas da Home e os episodios de uma temporada mostram a sinopse do item
// focado. Sao poucas dezenas de itens, entao o custo do Overview e pequeno; na
// grade da biblioteca (centenas de itens) ele fica de fora.
const RICH_FIELDS = [ItemFields.PrimaryImageAspectRatio, ItemFields.Overview];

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
    fields: RICH_FIELDS,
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
    fields: RICH_FIELDS,
    imageTypeLimit: 1,
    enableImageTypes: LIST_IMAGES,
  });
  return data.Items ?? [];
};

/**
 * O episodio a assistir de UMA serie: o que esta em andamento, ou o proximo nao
 * visto. E o que o botao "Assistir" da serie toca. Aqui `enableResumable` fica
 * ligado - ao contrario da Home, onde o em-andamento ja aparece no "Continuar".
 */
export const fetchSeriesNextUp = async (
  userId: string,
  seriesId: string,
): Promise<BaseItemDto | null> => {
  const { data } = await getTvShowsApi(getApi()).getNextUp({
    userId,
    seriesId,
    limit: 1,
    enableResumable: true,
    fields: RICH_FIELDS,
  });
  return data.Items?.[0] ?? null;
};

/** "Adicionados recentemente" de uma biblioteca. Series vem agrupadas, nao episodio a episodio. */
export const fetchLatest = async (userId: string, parentId: string): Promise<BaseItemDto[]> => {
  const { data } = await getUserLibraryApi(getApi()).getLatestMedia({
    userId,
    parentId,
    limit: 16,
    fields: RICH_FIELDS,
    imageTypeLimit: 1,
    enableImageTypes: LIST_IMAGES,
  });
  return data ?? [];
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
    fields: RICH_FIELDS,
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

/** "T1 E4", ou null se o episodio nao tiver numeracao. */
export const episodeCode = (item: BaseItemDto): string | null => {
  const s = item.ParentIndexNumber;
  const e = item.IndexNumber;
  if (s != null && e != null) return `T${s} E${e}`;
  if (e != null) return `E${e}`;
  return null;
};

/** Rotulo de uma linha: episodios ganham "Serie · T1 E4 · Titulo", o resto usa o nome. */
export const displayLabel = (item: BaseItemDto): string => {
  if (item.Type === BaseItemKind.Episode) {
    return [item.SeriesName, episodeCode(item), item.Name].filter(Boolean).join(' · ');
  }
  return item.Name ?? 'Sem título';
};

/** "1 h 32 min" / "48 min". */
export const formatRuntime = (ticks?: number | null): string | null => {
  const minutes = ticksToMinutes(ticks);
  if (!minutes) return null;
  if (minutes < 60) return `${minutes} min`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m ? `${h} h ${m} min` : `${h} h`;
};

/** Ano de uma serie: "2019–2023", "2019–" se continua, ou o ano de lancamento. */
const yearLabel = (item: BaseItemDto): string | null => {
  if (!item.ProductionYear) return null;
  if (item.Type !== BaseItemKind.Series) return String(item.ProductionYear);
  const end = item.EndDate ? new Date(item.EndDate).getFullYear() : null;
  if (item.Status === 'Continuing') return `${item.ProductionYear}–`;
  if (end && end !== item.ProductionYear) return `${item.ProductionYear}–${end}`;
  return String(item.ProductionYear);
};

/**
 * Pedacos da linha de metadados (ano, duracao, classificacao, nota). Cada um vira
 * um "chip" nos Detalhes e e unido por " · " no destaque da Home.
 */
export const metaParts = (item: BaseItemDto): string[] =>
  [
    yearLabel(item),
    item.Type === BaseItemKind.Series ? null : formatRuntime(item.RunTimeTicks),
    item.OfficialRating ?? null,
    item.CommunityRating ? `★ ${item.CommunityRating.toFixed(1)}` : null,
  ].filter((x): x is string => Boolean(x));

/**
 * As duas linhas de texto sob um cartao.
 * - `context: 'season'`: episodio dentro da propria serie, sem repetir o nome dela.
 * - fora disso, episodio mostra a serie em cima e o codigo + titulo embaixo.
 */
export const cardLines = (
  item: BaseItemDto,
  context: 'default' | 'season' = 'default',
): [string, string | null] => {
  if (item.Type === BaseItemKind.Episode) {
    if (context === 'season') {
      const n = item.IndexNumber != null ? `${item.IndexNumber}. ` : '';
      return [`${n}${item.Name ?? ''}`, formatRuntime(item.RunTimeTicks)];
    }
    return [
      item.SeriesName ?? item.Name ?? 'Sem título',
      [episodeCode(item), item.Name].filter(Boolean).join(' · ') || null,
    ];
  }
  if (item.Type === BaseItemKind.CollectionFolder || item.Type === BaseItemKind.UserView) {
    return [item.Name ?? 'Biblioteca', null];
  }
  return [item.Name ?? 'Sem título', yearLabel(item)];
};
