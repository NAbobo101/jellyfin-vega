// FlashList, AsyncStorage e gesture-handler no simulador.
import React from 'react';
import { FlatList, View } from 'react-native';

/** FlatList no lugar do FlashList. drawDistance etc. sao ignorados. */
export const FlashList = ({ drawDistance: _d, estimatedItemSize: _e, ...rest }: any) => (
  <FlatList {...rest} />
);

const PREFIX = 'jfsim:';
export const AsyncStorage = {
  getItem: async (k: string) => localStorage.getItem(PREFIX + k),
  setItem: async (k: string, v: string) => localStorage.setItem(PREFIX + k, v),
  removeItem: async (k: string) => localStorage.removeItem(PREFIX + k),
  multiGet: async (keys: string[]) => keys.map(k => [k, localStorage.getItem(PREFIX + k)] as const),
  multiSet: async (pairs: [string, string][]) =>
    pairs.forEach(([k, v]) => localStorage.setItem(PREFIX + k, v)),
  multiRemove: async (keys: string[]) => keys.forEach(k => localStorage.removeItem(PREFIX + k)),
};
export default AsyncStorage;

export const GestureHandlerRootView = (props: any) => <View {...props} />;
