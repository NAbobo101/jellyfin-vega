import AsyncStorage from '@react-native-async-storage/async-storage';
import { create } from 'zustand';

// Estado da sessao: um servidor, um usuario. Persistido em AsyncStorage.
// Nao ha storage seguro no Vega, entao o token fica protegido apenas pelo
// sandbox do app - limitacao conhecida e aceita para uso domestico.

const KEYS = {
  serverUrl: 'jf:serverUrl',
  accessToken: 'jf:accessToken',
  userId: 'jf:userId',
  userName: 'jf:userName',
  deviceId: 'jf:deviceId',
} as const;

export type Session = {
  serverUrl: string | null;
  accessToken: string | null;
  userId: string | null;
  userName: string | null;
};

type SessionStore = Session & {
  deviceId: string;
  hydrated: boolean;
  setServerUrl: (url: string) => Promise<void>;
  setAuth: (auth: {
    accessToken: string;
    userId: string;
    userName: string;
  }) => Promise<void>;
  logout: () => Promise<void>;
  hydrate: () => Promise<void>;
};

/** UUID v4 suficiente para identificar o aparelho. Nao precisa ser criptografico. */
const uuidv4 = () =>
  'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });

export const useSession = create<SessionStore>((set, get) => ({
  serverUrl: null,
  accessToken: null,
  userId: null,
  userName: null,
  deviceId: '',
  hydrated: false,

  hydrate: async () => {
    const pairs = await AsyncStorage.multiGet(Object.values(KEYS));
    const map = Object.fromEntries(pairs) as Record<string, string | null>;

    let deviceId = map[KEYS.deviceId];
    if (!deviceId) {
      deviceId = uuidv4();
      await AsyncStorage.setItem(KEYS.deviceId, deviceId);
    }

    set({
      serverUrl: map[KEYS.serverUrl] ?? null,
      accessToken: map[KEYS.accessToken] ?? null,
      userId: map[KEYS.userId] ?? null,
      userName: map[KEYS.userName] ?? null,
      deviceId,
      hydrated: true,
    });
  },

  setServerUrl: async url => {
    await AsyncStorage.setItem(KEYS.serverUrl, url);
    set({ serverUrl: url });
  },

  setAuth: async ({ accessToken, userId, userName }) => {
    await AsyncStorage.multiSet([
      [KEYS.accessToken, accessToken],
      [KEYS.userId, userId],
      [KEYS.userName, userName],
    ]);
    set({ accessToken, userId, userName });
  },

  logout: async () => {
    // A URL do servidor sobrevive ao logout: reconfigurar isso com o controle e chato.
    await AsyncStorage.multiRemove([KEYS.accessToken, KEYS.userId, KEYS.userName]);
    set({ accessToken: null, userId: null, userName: null });
    void get();
  },
}));
