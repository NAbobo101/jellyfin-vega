import type { StackNavigationProp } from '@amazon-devices/react-navigation__stack';
import type { RouteProp } from '@amazon-devices/react-navigation__core';

import type { OnDemandState } from './api/onDemand';

export type RootStackParamList = {
  Home: undefined;
  Library: { id: string; name: string; collectionType?: string | null };
  Details: { id: string };
  Player: { id: string; resume: boolean };
  Settings: undefined;
  Search: undefined;
  /**
   * Titulo fora da biblioteca. `pedido` e o do cartao, so como ponto de partida.
   * `hold` (so no desenvolvimento): para em "pronto" sem tocar.
   */
  OnDemand: { imdb: string; tipo?: 'serie'; pedido?: OnDemandState | null; hold?: boolean };
};

export type Nav = StackNavigationProp<RootStackParamList>;
export type ScreenRoute<T extends keyof RootStackParamList> = RouteProp<RootStackParamList, T>;
