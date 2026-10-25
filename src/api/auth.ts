import { getSessionApi } from '@jellyfin/sdk/lib/utils/api/session-api';
import { getUserApi } from '@jellyfin/sdk/lib/utils/api/user-api';
import type { Api } from '@jellyfin/sdk';
import {
  GeneralCommandType,
  MediaType,
  type AuthenticationResult,
} from '@jellyfin/sdk/lib/generated-client/models';

import { CLIENT_NAME, CLIENT_VERSION, DEVICE_NAME } from './client';
import { say } from '../debug/log';

const PROBE_TIMEOUT_MS = 10_000;

export type ServerInfo = { url: string; name: string; version: string };

/**
 * Valida o endereco do servidor com fetch cru (nao o SDK), porque isto roda antes
 * de existir um Api. Se o usuario digitou o esquema, respeita; senao tenta https e
 * depois http. O AbortController e essencial: numa LAN uma porta fechada trava em
 * vez de recusar.
 */
export const checkServer = async (input: string): Promise<ServerInfo> => {
  const trimmed = input.trim().replace(/\/+$/, '');
  if (!trimmed) throw new Error('Informe o endereco do servidor');

  const typedScheme = /^(https?):\/\//i.exec(trimmed)?.[1]?.toLowerCase();
  const host = trimmed.replace(/^https?:\/\//i, '');
  const schemes = typedScheme ? [typedScheme] : ['http', 'https'];

  let lastError = 'nao foi possivel conectar';

  for (const scheme of schemes) {
    const url = `${scheme}://${host}`;
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), PROBE_TIMEOUT_MS);
    try {
      const res = await fetch(`${url}/System/Info/Public`, { signal: abort.signal });
      if (!res.ok) {
        lastError = `servidor respondeu HTTP ${res.status}`;
        continue;
      }
      const data = await res.json();
      if (!data?.Version) {
        lastError = 'resposta nao parece ser de um servidor Jellyfin';
        continue;
      }
      say(`servidor ok: ${url} (${data.ServerName} / ${data.Version})`);
      return { url, name: data.ServerName ?? '', version: data.Version };
    } catch (err: any) {
      lastError = err?.name === 'AbortError' ? 'tempo esgotado' : String(err?.message ?? err);
    } finally {
      clearTimeout(timer);
    }
  }

  throw new Error(lastError);
};

/** Texto do aviso de login configurado no servidor, se houver. */
export const fetchLoginDisclaimer = async (serverUrl: string): Promise<string | null> => {
  try {
    const res = await fetch(`${serverUrl}/Branding/Configuration`);
    if (!res.ok) return null;
    const data = await res.json();
    return data?.LoginDisclaimer?.trim() || null;
  } catch {
    return null;
  }
};

/**
 * Diz ao servidor o que esta sessao toca e quais comandos aceita. Sem isto o
 * /Sessions mostrava PlayableMediaTypes e SupportedCommands vazios.
 *
 * O servidor guarda as capacidades POR SESSAO e so em memoria, entao vai a cada
 * abertura com token (sessao restaurada ou login novo), nao so no login.
 *
 * Os comandos ainda nao sao executados: eles chegam por WebSocket, que o app nao
 * abre. Sem esse canal o servidor mantem SupportsRemoteControl = false
 * (SessionInfo.cs) e nao oferece controle remoto desta sessao a ninguem.
 */
export const postCapabilities = async (api: Api) => {
  await getSessionApi(api).postFullCapabilities({
    clientCapabilitiesDto: {
      PlayableMediaTypes: [MediaType.Video, MediaType.Audio],
      SupportedCommands: [
        GeneralCommandType.DisplayMessage,
        GeneralCommandType.SetSubtitleStreamIndex,
        GeneralCommandType.SetAudioStreamIndex,
      ],
      SupportsMediaControl: true,
    },
  });
};

// --- Login por usuario e senha -------------------------------------------------

export const loginWithPassword = async (
  api: Api,
  username: string,
  password: string,
): Promise<AuthenticationResult> => {
  // Atencao: o campo e `Pw`, nao `Password`. E getAuthenticationApi nao existe no SDK 0.13.
  const { data } = await getUserApi(api).authenticateUserByName({
    authenticateUserByName: { Username: username, Pw: password },
  });
  if (!data.AccessToken || !data.User?.Id) {
    throw new Error('servidor nao retornou token');
  }
  return data;
};

// --- Quick Connect -------------------------------------------------------------

export type QuickConnectStart = { code: string; secret: string };

/**
 * O header MediaBrowser precisa ir a mao aqui: estas chamadas usam o axios cru,
 * e so os APIs gerados pelo SDK injetam `api.configuration.baseOptions`.
 */
const authHeader = (deviceId: string) =>
  [
    `MediaBrowser Client="${encodeURIComponent(CLIENT_NAME)}"`,
    `Device="${encodeURIComponent(DEVICE_NAME)}"`,
    `DeviceId="${encodeURIComponent(deviceId)}"`,
    `Version="${encodeURIComponent(CLIENT_VERSION)}"`,
  ].join(', ');

export const quickConnectEnabled = async (serverUrl: string): Promise<boolean> => {
  try {
    const res = await fetch(`${serverUrl}/QuickConnect/Enabled`);
    if (!res.ok) return false;
    return (await res.json()) === true;
  } catch {
    return false;
  }
};

export const quickConnectInitiate = async (
  api: Api,
  deviceId: string,
): Promise<QuickConnectStart> => {
  const { data } = await api.axiosInstance.post(
    `${api.basePath}/QuickConnect/Initiate`,
    undefined,
    { headers: { Authorization: authHeader(deviceId) } },
  );
  if (!data?.Code || !data?.Secret) throw new Error('Quick Connect nao retornou codigo');
  return { code: data.Code, secret: data.Secret };
};

/** true quando o usuario aprovou o codigo em outro aparelho. */
export const quickConnectCheck = async (api: Api, secret: string): Promise<boolean> => {
  try {
    const { data } = await api.axiosInstance.get(`${api.basePath}/QuickConnect/Connect`, {
      params: { secret },
    });
    return data?.Authenticated === true;
  } catch (err: any) {
    // 404 = secret expirou ou foi revogado; qualquer outra coisa e transitoria.
    if (err?.response?.status === 404) throw new Error('codigo expirou, gere outro');
    return false;
  }
};

export const quickConnectAuthenticate = async (
  api: Api,
  secret: string,
  deviceId: string,
): Promise<AuthenticationResult> => {
  const { data } = await api.axiosInstance.post<AuthenticationResult>(
    `${api.basePath}/Users/AuthenticateWithQuickConnect`,
    { Secret: secret },
    { headers: { Authorization: authHeader(deviceId) } },
  );
  if (!data?.AccessToken || !data.User?.Id) throw new Error('servidor nao retornou token');
  return data;
};
