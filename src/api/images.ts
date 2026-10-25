import { getImageApi } from '@jellyfin/sdk/lib/utils/api/image-api';
import { BaseItemKind, ImageType } from '@jellyfin/sdk/lib/generated-client/models';
import type { BaseItemDto } from '@jellyfin/sdk/lib/generated-client/models';

import { getApi } from './client';

// Tamanhos deliberadamente modestos: o Stick HD tem ~1 GB de RAM. O servidor
// redimensiona; nunca baixar a imagem original. Larguras em pixels REAIS, o
// dobro dos dp em que a imagem aparece (escala 2x do Vega).
const POSTER_WIDTH = 240;
const LANDSCAPE_WIDTH = 440;
const BACKDROP_WIDTH = 1280;
const QUALITY = 70;
const BACKDROP_QUALITY = 60;

type Candidate = { itemId: string; type: ImageType; tag?: string };

const urlFor = (c: Candidate, fillWidth: number, quality = QUALITY) =>
  getImageApi(getApi()).getItemImageUrlById(c.itemId, c.type, {
    fillWidth,
    quality,
    tag: c.tag,
  });

/**
 * Cadeia de fallback de capa (2:3), portada do jellyfin-androidtv (JellyfinImage.kt):
 * o proprio item, depois a serie, depois o pai, e por fim thumb ou backdrop.
 * Sem isso, episodios e temporadas aparecem sem arte.
 */
const posterCandidates = (item: BaseItemDto): Candidate[] => {
  const out: Candidate[] = [];
  const id = item.Id;

  if (id && item.ImageTags?.Primary) {
    out.push({ itemId: id, type: ImageType.Primary, tag: item.ImageTags.Primary });
  }
  if (item.SeriesId && item.SeriesPrimaryImageTag) {
    out.push({ itemId: item.SeriesId, type: ImageType.Primary, tag: item.SeriesPrimaryImageTag });
  }
  if (item.ParentPrimaryImageItemId && item.ParentPrimaryImageTag) {
    out.push({
      itemId: item.ParentPrimaryImageItemId,
      type: ImageType.Primary,
      tag: item.ParentPrimaryImageTag,
    });
  }
  if (id && item.ImageTags?.Thumb) {
    out.push({ itemId: id, type: ImageType.Thumb, tag: item.ImageTags.Thumb });
  }
  if (id && item.BackdropImageTags?.length) {
    out.push({ itemId: id, type: ImageType.Backdrop, tag: item.BackdropImageTags[0] });
  }
  return out;
};

/**
 * Cadeia para cartao 16:9. A ordem muda conforme o tipo:
 * - episodio: a Primary DELE e um quadro do video, que e o que se quer ver;
 * - bibliotecas e pastas: a Primary ja e larga;
 * - filmes e series: Thumb (arte larga com titulo), depois backdrop.
 * Por ultimo, o que for da serie, para nao sobrar cartao vazio.
 */
const landscapeCandidates = (item: BaseItemDto): Candidate[] => {
  const out: Candidate[] = [];
  const id = item.Id;
  const primary = id && item.ImageTags?.Primary
    ? { itemId: id, type: ImageType.Primary, tag: item.ImageTags.Primary }
    : null;
  const wideFirst =
    item.Type === BaseItemKind.Episode ||
    item.Type === BaseItemKind.CollectionFolder ||
    item.Type === BaseItemKind.UserView ||
    item.Type === BaseItemKind.Folder;

  if (wideFirst && primary) out.push(primary);
  if (id && item.ImageTags?.Thumb) {
    out.push({ itemId: id, type: ImageType.Thumb, tag: item.ImageTags.Thumb });
  }
  if (id && item.BackdropImageTags?.length) {
    out.push({ itemId: id, type: ImageType.Backdrop, tag: item.BackdropImageTags[0] });
  }
  if (item.ParentThumbItemId && item.ParentThumbImageTag) {
    out.push({ itemId: item.ParentThumbItemId, type: ImageType.Thumb, tag: item.ParentThumbImageTag });
  }
  if (item.ParentBackdropItemId && item.ParentBackdropImageTags?.length) {
    out.push({
      itemId: item.ParentBackdropItemId,
      type: ImageType.Backdrop,
      tag: item.ParentBackdropImageTags[0],
    });
  }
  if (!wideFirst && primary) out.push(primary);
  return out;
};

export const posterUrl = (item: BaseItemDto, width = POSTER_WIDTH): string | undefined => {
  const [best] = posterCandidates(item);
  return best ? urlFor(best, width) : undefined;
};

export const landscapeUrl = (item: BaseItemDto, width = LANDSCAPE_WIDTH): string | undefined => {
  const [best] = landscapeCandidates(item);
  return best ? urlFor(best, width) : undefined;
};

/**
 * Imagem de fundo (Home e Detalhes). So backdrop de verdade - do item ou da
 * serie. Sem backdrop, nao ha fundo: esticar uma capa 2:3 para 16:9 fica pior
 * do que o fundo liso.
 */
export const backdropUrl = (item: BaseItemDto): string | undefined => {
  if (item.Id && item.BackdropImageTags?.length) {
    return urlFor(
      { itemId: item.Id, type: ImageType.Backdrop, tag: item.BackdropImageTags[0] },
      BACKDROP_WIDTH,
      BACKDROP_QUALITY,
    );
  }
  if (item.ParentBackdropItemId && item.ParentBackdropImageTags?.length) {
    return urlFor(
      {
        itemId: item.ParentBackdropItemId,
        type: ImageType.Backdrop,
        tag: item.ParentBackdropImageTags[0],
      },
      BACKDROP_WIDTH,
      BACKDROP_QUALITY,
    );
  }
  return undefined;
};
