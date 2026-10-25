import type { StackNavigationProp } from '@amazon-devices/react-navigation__stack';
import type { RouteProp } from '@amazon-devices/react-navigation__core';

export type RootStackParamList = {
  Home: undefined;
  Library: { id: string; name: string; collectionType?: string | null };
  Details: { id: string };
  Player: { id: string; resume: boolean };
  Settings: undefined;
  Search: undefined;
};

export type Nav = StackNavigationProp<RootStackParamList>;
export type ScreenRoute<T extends keyof RootStackParamList> = RouteProp<RootStackParamList, T>;
