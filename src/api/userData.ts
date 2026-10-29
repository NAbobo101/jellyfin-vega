import { getPlaystateApi } from '@jellyfin/sdk/lib/utils/api/playstate-api';
import { getUserLibraryApi } from '@jellyfin/sdk/lib/utils/api/user-library-api';
import type { UserItemDataDto } from '@jellyfin/sdk/lib/generated-client/models';

import { getApi } from './client';
import { say } from '../debug/log';

/**
 * Marca ou desmarca "assistido" (POST/DELETE /UserPlayedItems/{id}). Os dois
 * zeram a posicao salva no servidor: depois disso o item sai do "Continuar".
 * Devolve o UserData novo, para a tela se atualizar sem reler o item.
 */
export const setPlayed = async (
  itemId: string,
  userId: string,
  played: boolean,
): Promise<UserItemDataDto> => {
  const api = getPlaystateApi(getApi());
  const { data } = played
    ? await api.markPlayedItem({ itemId, userId })
    : await api.markUnplayedItem({ itemId, userId });
  say(`userdata: ${itemId} assistido=${data.Played}`);
  return data;
};

/** Favorito (POST/DELETE /UserFavoriteItems/{id}). Devolve o UserData novo. */
export const setFavorite = async (
  itemId: string,
  userId: string,
  favorite: boolean,
): Promise<UserItemDataDto> => {
  const api = getUserLibraryApi(getApi());
  const { data } = favorite
    ? await api.markFavoriteItem({ itemId, userId })
    : await api.unmarkFavoriteItem({ itemId, userId });
  say(`userdata: ${itemId} favorito=${data.IsFavorite}`);
  return data;
};
