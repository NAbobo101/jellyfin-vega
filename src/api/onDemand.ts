import { getApi } from './client';
import { say } from '../debug/log';

// Catalogo sob demanda: titulos que o Jellyfin ainda nao tem, mas que o servidor
// consegue por no catalogo quando alguem pede. A API e do servidor do usuario, no
// mesmo host:porta do Jellyfin, em /sobdemanda/api/. So as rotas e campos que ela
// documenta - nada alem disso.
//
// Buscar e ver detalhes nao baixam nada. Pedir so grava o titulo no catalogo; o
// download comeca no PLAY (PlaybackInfo do item_id).

// O simulador do navegador chama por um proxy do Vite: a API nao responde CORS
// (OPTIONS da 501, medido), e o navegador recusaria o pedido com cabecalho proprio.
declare const __JF_ONDEMAND_BASE__: string | undefined;

const SEARCH_TIMEOUT_MS = 30_000; // a primeira busca de um termo consulta TMDb + YTS
const DEFAULT_TIMEOUT_MS = 20_000;

export type OnDemandKind = 'filme' | 'serie';
export type OnDemandState = 'preparando' | 'pronto' | 'erro';

/** Cartao da busca. Filme vem SEM `tipo`. */
export type OnDemandCard = {
  tipo?: 'serie';
  imdb: string;
  tvdb?: string | number | null;
  tmdb?: string | number | null;
  nome: string;
  nome_original?: string | null;
  ano?: number | null;
  nota?: number | null;
  poster?: string | null;
  qualidades?: string[];
  seeds?: number | null;
  pedido?: OnDemandState | null;
};

export type OnDemandDetails = {
  nome: string;
  nome_original?: string | null;
  ano?: number | null;
  sinopse?: string | null;
  /** Marca, nao texto: true quando a `sinopse` so existe em ingles (medido). */
  sinopse_em_ingles?: boolean | null;
  duracao_min?: number | null;
  generos?: string[];
  nota?: number | null;
  elenco?: { nome: string; personagem?: string | null }[];
  trailer_youtube?: string | null;
  poster?: string | null;
  fundo?: string | null;
  qualidades?: string[];
  // So serie:
  temporadas?: number | null;
  episodios?: number | null;
  estado_serie?: string | null;
  pedido?: OnDemandState | null;
};

export type OnDemandRequest = {
  imdb: string;
  estado: OnDemandState;
  item_id?: string | null;
  detalhe?: string | null;
};

export const kindOf = (card: { tipo?: string }): OnDemandKind =>
  card.tipo === 'serie' ? 'serie' : 'filme';

/** Erro com o texto do servidor ({"erro": "..."}), pronto para mostrar na tela. */
export class OnDemandError extends Error {
  status: number | null;
  constructor(status: number | null, message: string) {
    super(message);
    this.status = status;
  }
}

const baseUrl = () =>
  typeof __JF_ONDEMAND_BASE__ !== 'undefined'
    ? __JF_ONDEMAND_BASE__
    : `${getApi().basePath}/sobdemanda/api/`;

/**
 * Toda chamada passa por aqui. Sem token nao sai pedido nenhum. O token vai no
 * X-Emby-Token; o interceptor do client.ts poe tambem o Authorization de sempre
 * e trata o 401 (sessao invalida -> login).
 */
const request = async <T>(
  method: 'get' | 'post',
  path: string,
  options: { params?: Record<string, string>; body?: unknown; timeout?: number } = {},
): Promise<{ status: number; data: T }> => {
  const api = getApi();
  if (!api.accessToken) throw new OnDemandError(401, 'Sessão sem token; entre de novo.');
  try {
    const res = await api.axiosInstance.request<T>({
      method,
      url: baseUrl() + path,
      params: options.params,
      data: options.body,
      headers: {
        'X-Emby-Token': api.accessToken,
        ...(options.body !== undefined ? { 'Content-Type': 'application/json' } : null),
      },
      timeout: options.timeout ?? DEFAULT_TIMEOUT_MS,
    });
    return { status: res.status, data: res.data };
  } catch (err: any) {
    const status: number | null = err?.response?.status ?? null;
    const erro = err?.response?.data?.erro;
    const message =
      typeof erro === 'string' && erro
        ? erro
        : status != null
          ? `O servidor sob demanda respondeu HTTP ${status}.`
          : err?.code === 'ECONNABORTED'
            ? 'O servidor sob demanda não respondeu a tempo.'
            : 'Sem conexão com o servidor sob demanda.';
    say(`sobdemanda: ${method.toUpperCase()} ${path.split('?')[0]} falhou (HTTP ${status ?? '-'}): ${message}`);
    throw new OnDemandError(status, message);
  }
};

export const searchOnDemand = async (term: string): Promise<OnDemandCard[]> => {
  const t0 = Date.now();
  const { data } = await request<{ resultados?: OnDemandCard[] }>('get', 'buscar', {
    params: { q: term },
    timeout: SEARCH_TIMEOUT_MS,
  });
  const cards = (data?.resultados ?? []).filter(c => c && c.imdb);
  say(`sobdemanda: buscar '${term}' ${cards.length} cartoes em ${Date.now() - t0} ms`);
  return cards;
};

export const fetchOnDemandDetails = async (imdb: string, kind: OnDemandKind): Promise<OnDemandDetails> => {
  const { data } = await request<OnDemandDetails>('get', `detalhes/${encodeURIComponent(imdb)}`, {
    params: kind === 'serie' ? { tipo: 'serie' } : undefined,
  });
  return data;
};

export const requestOnDemand = async (imdb: string, kind: OnDemandKind): Promise<OnDemandRequest> => {
  const { status, data } = await request<OnDemandRequest>('post', 'pedir', {
    body: kind === 'serie' ? { imdb, tipo: 'serie' } : { imdb },
  });
  say(`sobdemanda: pedir ${imdb} (${kind}) -> HTTP ${status} ${data?.estado}`);
  return data;
};

export const fetchOnDemandRequest = async (imdb: string): Promise<OnDemandRequest> => {
  const { data } = await request<OnDemandRequest>('get', `pedido/${encodeURIComponent(imdb)}`);
  return data;
};

/**
 * Ao abrir QUALQUER serie: o servidor decide se ela e do catalogo. Devolve o
 * status HTTP - 202 comecou a pesquisar o que falta, 422 e serie local.
 */
export const startSeriesCompletion = async (itemId: string): Promise<number> => {
  try {
    const { status } = await request('post', 'completar', { body: { item_id: itemId } });
    return status;
  } catch (err) {
    if (err instanceof OnDemandError && err.status != null) return err.status;
    throw err;
  }
};

/**
 * Andamento do completar. `estado` e `detalhe` nao estavam na especificacao, mas
 * vem na resposta (medido: {"estado": "pronto", "encontrados": 0, "detalhe":
 * "5 de 5 episodios"}); o Joao autorizou usar o `estado` para parar de consultar.
 */
export type SeriesCompletion = {
  encontrados?: number;
  estado?: string;
  detalhe?: string | null;
};

export const fetchSeriesCompletion = async (tvdb: string): Promise<SeriesCompletion> => {
  const { data } = await request<SeriesCompletion>('get', `completar/${encodeURIComponent(tvdb)}`);
  return data ?? {};
};

/**
 * As imagens vem do TMDb (ou do YTS) em tamanho cheio. No TMDb o tamanho faz
 * parte do caminho (/t/p/w500/...): pedimos o que a tela usa - um cartao de
 * 112 dp nao precisa de um poster de 500 px decodificado na memoria do Stick.
 * Qualquer outra URL fica como veio. Sem token: o RN nao manda cabecalho nenhum.
 */
export const tmdbSized = (url: string | null | undefined, size: 'w185' | 'w342' | 'w1280') => {
  if (!url) return undefined;
  return url.replace(/^(https:\/\/image\.tmdb\.org\/t\/p\/)(w\d+|original)\//, `$1${size}/`);
};

/** Melhor qualidade oferecida ("2160p" > "1080p" > "720p"). */
export const bestQuality = (qualidades?: string[]) => {
  if (!qualidades?.length) return null;
  return [...qualidades].sort((a, b) => (parseInt(b, 10) || 0) - (parseInt(a, 10) || 0))[0];
};
