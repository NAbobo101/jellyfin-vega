import { Jellyfin } from '@jellyfin/sdk';
import type { Api } from '@jellyfin/sdk';

import { say } from '../debug/log';

// Instancia unica do cliente Jellyfin. O `Api` e recriado sempre que o token muda,
// porque `api.accessToken` e uma propriedade simples e os sub-APIs leem
// `api.configuration` no momento em que sao construidos.

export const CLIENT_NAME = 'Jellyfin Vega';
export const CLIENT_VERSION = '0.1.0';

// O simulador do navegador (tools/websim) define este nome no build do Vite. Sem
// isso ele se apresentava ao servidor como "Fire TV Stick HD", e nos logs os plays
// dele - que saem pela VPS - pareciam a TV alternando entre tunel e LAN.
declare const __JF_DEVICE_NAME__: string | undefined;
export const DEVICE_NAME =
  typeof __JF_DEVICE_NAME__ !== 'undefined' ? __JF_DEVICE_NAME__ : 'Fire TV Stick HD';

/** O axios do @jellyfin/sdk vem SEM timeout: numa LAN uma porta morta trava 75-120s. */
const REQUEST_TIMEOUT_MS = 15_000;

/** Log de cada requisicao no coletor. Util no desenvolvimento, custa uma ida a rede por chamada. */
const LOG_HTTP = false;

let jellyfin: Jellyfin | null = null;
let api: Api | null = null;
let onUnauthorized: (() => void) | null = null;

export const setUnauthorizedHandler = (handler: () => void) => {
  onUnauthorized = handler;
};

const getJellyfin = (deviceId: string) => {
  if (!jellyfin) {
    jellyfin = new Jellyfin({
      clientInfo: { name: CLIENT_NAME, version: CLIENT_VERSION },
      deviceInfo: { id: deviceId, name: DEVICE_NAME },
    });
  }
  return jellyfin;
};

/** Cria (ou recria) o Api. Chamar sempre que serverUrl ou token mudarem. */
export const buildApi = (
  serverUrl: string,
  deviceId: string,
  accessToken?: string | null,
): Api => {
  const instance = getJellyfin(deviceId).createApi(serverUrl, accessToken ?? undefined);

  instance.axiosInstance.defaults.timeout = REQUEST_TIMEOUT_MS;

  // O SDK so poe o cabecalho Authorization nas classes geradas (getXxxApi). As
  // chamadas cruas ao axiosInstance - teste de banda, legenda, limpeza de
  // transcode - saiam SEM token: 401 medido no /Playback/BitrateTest e no
  // DELETE /Videos/ActiveEncodings. O token vai sempre no cabecalho, nunca na
  // query (a VPS grava URLs completas em log).
  instance.axiosInstance.interceptors.request.use(config => {
    if (config.headers && !config.headers.Authorization) {
      config.headers.Authorization = instance.authorizationHeader;
    }
    return config;
  });

  // Diagnostico: mostra a URL real que sai do aparelho. Foi isto que revelou o
  // `GET /Items` sem query string (URL/URLSearchParams incompletos no RN).
  // Cada log e uma requisicao extra ao coletor - desligar antes de medir
  // desempenho ou durante reproducao de video.
  if (LOG_HTTP) {
    instance.axiosInstance.interceptors.request.use(config => {
      say(`HTTP ${config.method?.toUpperCase()} ${config.url}`);
      return config;
    });
  }

  instance.axiosInstance.interceptors.response.use(
    response => response,
    error => {
      const status = error?.response?.status;
      const url = String(error?.config?.url ?? '');

      // So 401 significa "token invalido". 403 e autorizacao de recurso (o
      // usuario existe mas nao pode aquilo) e NAO deve derrubar a sessao.
      //
      // E endpoints de limpeza ficam de fora por completo: um DELETE de
      // ActiveEncodings que falha ao encerrar um transcode ja encerrado nao
      // pode deslogar o usuario no meio do uso. Foi exatamente isso que
      // aconteceu depois da primeira reproducao.
      // O teste de banda tambem: uma medicao que falha nao pode deslogar ninguem
      // (aconteceu no simulador antes do cabecalho acima).
      const isCleanup = /ActiveEncodings|Sessions\/Playing|Playback\/BitrateTest/i.test(url);
      if (status === 401 && !isCleanup) {
        say(`sessao expirada (HTTP 401) em ${url.slice(0, 100)}`);
        onUnauthorized?.();
      } else if (status === 401 || status === 403) {
        say(`HTTP ${status} ignorado (nao derruba sessao) em ${url.slice(0, 100)}`);
      }
      return Promise.reject(error);
    },
  );

  api = instance;
  return instance;
};

export const getApi = (): Api => {
  if (!api) throw new Error('Api ainda nao foi construida');
  return api;
};

export const hasApi = () => api !== null;

export const clearApi = () => {
  api = null;
};
