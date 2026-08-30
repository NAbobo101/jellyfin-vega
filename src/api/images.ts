import { getImageApi } from '@jellyfin/sdk/lib/utils/api/image-api';
import { ImageType } from '@jellyfin/sdk/lib/generated-client/models';
import type { BaseItemDto } from '@jellyfin/sdk/lib/generated-client/models';

import { getApi } from './client';

// Tamanhos deliberadamente modestos: o Stick HD tem ~1 GB de RAM e saida 1080p.
// O servidor redimensiona; nunca baixar a imagem original.
const POSTER_WIDTH = 300;
const BACKDROP_WIDTH = 960;
const QUALITY = 70;

type Candidate = { itemId: string; type: ImageType; tag?: string };

/**
 * Cadeia de fallback de imagem, portada do jellyfin-androidtv (JellyfinImage.kt):
 * o proprio item, depois o pai, depois a serie, e por fim um backdrop.
 * Sem isso, episodios e temporadas aparecem sem arte.
 */
const posterCandidates = (item: BaseItemDto): Candidate[] => {
  const out: Candidate[] = [];
  const id = item.Id;

  if (id && item.ImageTags?.Primary) {
    out.push({ itemId: id, type: ImageType.Primary, tag: item.ImageTags.Primary });
  }
  if (item.SeriesId && item.SeriesPrimaryImageTag) {
    out.push({
      itemId: item.SeriesId,
      type: ImageType.Primary,
      tag: item.SeriesPrimaryImageTag,
    });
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

export const posterUrl = (
  item: BaseItemDto,
  width = POSTER_WIDTH,
): string | undefined => {
  const [best] = posterCandidates(item);
  if (!best) return undefined;
  return getImageApi(getApi()).getItemImageUrlById(best.itemId, best.type, {
    fillWidth: width,
    quality: QUALITY,
    tag: best.tag,
  });
};

/** Imagem larga para o topo da tela de detalhes. */
export const backdropUrl = (item: BaseItemDto): string | undefined => {
  const api = getApi();
  const image = getImageApi(api);

  if (item.Id && item.BackdropImageTags?.length) {
    return image.getItemImageUrlById(item.Id, ImageType.Backdrop, {
      fillWidth: BACKDROP_WIDTH,
      quality: QUALITY,
      tag: item.BackdropImageTags[0],
    });
  }
  if (item.ParentBackdropItemId && item.ParentBackdropImageTags?.length) {
    return image.getItemImageUrlById(item.ParentBackdropItemId, ImageType.Backdrop, {
      fillWidth: BACKDROP_WIDTH,
      quality: QUALITY,
      tag: item.ParentBackdropImageTags[0],
    });
  }
  return posterUrl(item, BACKDROP_WIDTH);
};
