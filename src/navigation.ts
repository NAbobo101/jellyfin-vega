import type { StackNavigationProp } from '@amazon-devices/react-navigation__stack';
import type { RouteProp } from '@amazon-devices/react-navigation__core';

import type { OnDemandState } from './api/onDemand';

export type RootStackParamList = {
  Home: undefined;
  Library: { id: string; name: string; collectionType?: string | null };
  Details: { id: string };
  /**
   * `autoRun`: quantos episodios seguidos entraram por autoplay ate este (para o
   * "Ainda esta assistindo?"). `startAt` (so no desenvolvimento): comeca neste
   * segundo do filme. `audioLang`: idioma de audio escolhido no episodio
   * anterior ("eng"), para o proximo abrir na mesma lingua.
   */
  Player: { id: string; resume: boolean; autoRun?: number; startAt?: number; audioLang?: string };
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
