import { getMediaInfoApi } from '@jellyfin/sdk/lib/utils/api/media-info-api';
import { getPlaystateApi } from '@jellyfin/sdk/lib/utils/api/playstate-api';
import { PlayMethod, SubtitleDeliveryMethod } from '@jellyfin/sdk/lib/generated-client/models';
import type {
  MediaSourceInfo,
  MediaStream,
} from '@jellyfin/sdk/lib/generated-client/models';

import { getApi } from './client';
import { createDeviceProfile } from './deviceProfile';
import { parseSubtitles, type Cue } from '../player/subtitles';
import { say } from '../debug/log';

const TICKS_PER_MS = 10_000;

/**
 * Cues ja buscadas nesta sessao, por URL (que carrega o item e o indice da faixa).
 *
 * Trocar de legenda ida e volta era pagar a extracao do servidor de novo - 23 s
 * medidos. O teto existe para nao segurar dezenas de faixas de um item que tem
 * 92 legendas.
 */
const cueCache = new Map<string, Cue[]>();
const CUE_CACHE_MAX = 8;

/** Se ja temos as cues, nao ha espera - e quem chama nem precisa pausar. */
export const hasCachedCues = (url: string) => cueCache.has(url);

/** Extrair legenda embutida com ffmpeg leva tempo na primeira vez. */
const SUBTITLE_TIMEOUT_MS = 90_000;

export const msToTicks = (ms: number) => Math.round(ms * TICKS_PER_MS);
export const ticksToMs = (ticks: number) => Math.round(ticks / TICKS_PER_MS);

export type SubtitleTrack = {
  /** Indice do stream no MediaSource - e o que o servidor espera em subtitleStreamIndex. */
  streamIndex: number;
  label: string;
  language: string;
  /**
   * 'external' = o servidor serve como arquivo; anexavel com addTextTrack, troca instantanea.
   * 'burn'     = legenda de imagem (PGS/VobSub); so existe queimada no video, exige recarregar.
   */
  delivery: 'external' | 'burn';
  url?: string;
  mimeType?: string;
};

export type PlaybackPlan = {
  url: string;
  /** 'MP4' = modo URL nativo (sem MSE). 'HLS' = precisa do hls.js. */
  kind: 'direct' | 'hls';
  playMethod: PlayMethod;
  playSessionId: string;
  mediaSourceId: string;
  container: string;
  runTimeTicks: number;
  startPositionTicks: number;
  subtitles: SubtitleTrack[];
};

// O Jellyfin serve a legenda no formato pedido na EXTENSAO da rota
// (/Subtitles/{index}/0/Stream.{formato}) e converte se precisar.
//
// Pedimos SRT, e nao WebVTT, por um motivo medido: o WebVTT que este servidor
// gera chega com tres coisas que a camada de legendas do Vega nao engole.
//
//   1. um BOM (EF BB BF) antes de WEBVTT. E legal pela especificacao, mas a
//      mesma especificacao manda o parser ABORTAR em silencio quando nao
//      reconhece a assinatura - sem cue, sem erro, sem log.
//   2. um bloco Region:, e a documentacao do Vega lista VTTRegion como NAO
//      suportado.
//   3. region:subtitle line:90% em TODA cue - o mesmo formato de cue settings
//      que ja foi reportado a Amazon causando nao-exibicao total.
//
// SRT nao tem regiao nem cue settings, entao nao ha como cair em (2) nem (3),
// e o parser nativo e outro. O proprio app de exemplo da Amazon implementou
// legenda com SRT.
const SUB_FORMAT = 'srt';
const SUB_MIME = 'application/x-subtitle';

const asSubtitleUrl = (deliveryUrl: string): string => {
  const [path, query] = deliveryUrl.split('?');
  // Troca a extensao pedida. Sem regex de proposito: a barra invertida do
  // escape ja se perdeu uma vez no caminho ate aqui e o padrao passou a casar
  // qualquer caractere antes da extensao.
  const dot = path.lastIndexOf('.');
  const converted =
    dot > path.lastIndexOf('/') ? `${path.slice(0, dot)}.${SUB_FORMAT}` : `${path}.${SUB_FORMAT}`;
  return query ? `${converted}?${query}` : converted;
};

/**
 * Faixas de legenda oferecidas para este item.
 *
 * O filtro certo e `DeliveryMethod`, NAO `IsExternal`. Sao coisas diferentes:
 *   IsExternal     - a legenda ja era um arquivo separado no disco (sidecar .srt)
 *   DeliveryMethod - como o servidor vai ENTREGAR a faixa a este cliente
 *
 * Legendas embutidas no container tem `IsExternal: false`, mas como nosso
 * SubtitleProfiles pede `External` para formatos de texto, o servidor as converte
 * e devolve com `DeliveryMethod: External` + `DeliveryUrl`. Filtrar por IsExternal
 * descartava justamente essas - por isso "nao aparecem todas as legendas".
 */
const collectSubtitles = (source: MediaSourceInfo, basePath: string): SubtitleTrack[] => {
  const streams = (source.MediaStreams ?? []).filter((s: MediaStream) => s.Type === 'Subtitle');

  return streams
    .map((s: MediaStream): SubtitleTrack | null => {
      const streamIndex = s.Index ?? -1;
      const flags = [s.IsDefault ? 'padrao' : null, s.IsForced ? 'forcada' : null].filter(Boolean);
      const base = s.DisplayTitle ?? s.Language ?? `Legenda ${streamIndex}`;
      const label = flags.length ? `${base} (${flags.join(', ')})` : base;

      if (s.DeliveryMethod === SubtitleDeliveryMethod.External && s.DeliveryUrl) {
        const raw = s.DeliveryUrl.startsWith('http')
          ? s.DeliveryUrl
          : `${basePath}${s.DeliveryUrl}`;
        return {
          streamIndex,
          label,
          language: s.Language ?? '',
          delivery: 'external',
          url: asSubtitleUrl(raw),
          mimeType: SUB_MIME,
        };
      }

      // Legenda de imagem: nao ha faixa de texto para anexar, o servidor precisa
      // queimar no video. Continua listada, mas trocar custa recarregar.
      if (s.DeliveryMethod === SubtitleDeliveryMethod.Encode) {
        return {
          streamIndex,
          label: `${label} (embutida)`,
          language: s.Language ?? '',
          delivery: 'burn',
        };
      }

      // Embed/Hls/Drop: sem caminho no cliente hoje.
      return null;
    })
    .filter((t): t is SubtitleTrack => t !== null);
};

/**
 * Pergunta ao servidor como tocar o item e traduz a resposta num plano.
 *
 * Quem decide direct play vs transcode e o SERVIDOR, a partir do DeviceProfile
 * que mandamos. O cliente so le o primeiro ramo verdadeiro.
 */
export const planPlayback = async (params: {
  itemId: string;
  userId: string;
  startPositionTicks?: number;
  audioStreamIndex?: number;
  subtitleStreamIndex?: number;
  /** Desliga direct play: usado no fallback quando o container e recusado. */
  forceTranscode?: boolean;
}): Promise<PlaybackPlan> => {
  const api = getApi();
  const startPositionTicks = params.startPositionTicks ?? 0;

  const { data } = await getMediaInfoApi(api).getPostedPlaybackInfo({
    itemId: params.itemId,
    playbackInfoDto: {
      UserId: params.userId,
      DeviceProfile: createDeviceProfile(),
      StartTimeTicks: startPositionTicks,
      AudioStreamIndex: params.audioStreamIndex,
      SubtitleStreamIndex: params.subtitleStreamIndex,
      EnableDirectPlay: !params.forceTranscode,
      EnableDirectStream: !params.forceTranscode,
      EnableTranscoding: true,
      AllowVideoStreamCopy: true,
      AllowAudioStreamCopy: true,
      AutoOpenLiveStream: true,
    },
  });

  // O Jellyfin reporta falha de negociacao como HTTP 200 com ErrorCode e sem
  // MediaSources - por isso a checagem explicita.
  const source = data.MediaSources?.[0];
  if (!source) {
    throw new Error(`servidor nao ofereceu stream (${data.ErrorCode ?? 'sem ErrorCode'})`);
  }

  const playSessionId = data.PlaySessionId ?? '';
  const subtitles = collectSubtitles(source, api.basePath);

  // TranscodingUrl ja vem pronta e com os parametros certos. Nunca montar
  // master.m3u8/main.m3u8 a mao: essas rotas nem existem no spec OpenAPI.
  if (source.TranscodingUrl) {
    const url = api.basePath + source.TranscodingUrl;
    const isHls = source.TranscodingSubProtocol === 'hls' || url.includes('.m3u8');
    say(
      `playback: ${isHls ? 'HLS' : 'stream'} via transcode · container=${source.TranscodingContainer ?? '?'}`,
    );
    return {
      url,
      kind: isHls ? 'hls' : 'direct',
      playMethod: source.SupportsDirectStream ? PlayMethod.DirectStream : PlayMethod.Transcode,
      playSessionId,
      mediaSourceId: source.Id ?? params.itemId,
      container: source.TranscodingContainer ?? 'ts',
      runTimeTicks: source.RunTimeTicks ?? 0,
      startPositionTicks,
      subtitles,
    };
  }

  // Direct play: modo URL nativo do Vega, sem MSE. `api_key` vai na query porque
  // header nao serve para o elemento de midia.
  const container = source.Container ?? 'mp4';
  const url = api.getUri(`/Videos/${params.itemId}/stream.${container}`, {
    static: true,
    mediaSourceId: source.Id,
    api_key: api.accessToken,
    playSessionId,
  });
  say(`playback: direct play · container=${container}`);

  return {
    url,
    kind: 'direct',
    playMethod: PlayMethod.DirectPlay,
    playSessionId,
    mediaSourceId: source.Id ?? params.itemId,
    container,
    runTimeTicks: source.RunTimeTicks ?? 0,
    startPositionTicks,
    subtitles,
  };
};

// --- Reportes de progresso ----------------------------------------------------
//
// O `playSessionId` precisa ir em TODOS os reportes: e por ele que o servidor
// encerra o job de transcode quando a reproducao para.

type ReportBase = {
  itemId: string;
  plan: PlaybackPlan;
  positionMs: number;
  paused?: boolean;
};

const commonInfo = ({ itemId, plan, positionMs, paused }: ReportBase) => ({
  ItemId: itemId,
  MediaSourceId: plan.mediaSourceId,
  PlaySessionId: plan.playSessionId,
  PositionTicks: msToTicks(positionMs),
  PlayMethod: plan.playMethod,
  IsPaused: paused ?? false,
  IsMuted: false,
  CanSeek: true,
});

export const reportStart = async (params: ReportBase) => {
  await getPlaystateApi(getApi()).reportPlaybackStart({
    playbackStartInfo: commonInfo({ ...params, paused: false }),
  });
};

export const reportProgress = async (params: ReportBase) => {
  await getPlaystateApi(getApi()).reportPlaybackProgress({
    playbackProgressInfo: commonInfo(params),
  });
};

export const reportStopped = async (params: ReportBase) => {
  const api = getApi();
  await getPlaystateApi(api).reportPlaybackStopped({
    playbackStopInfo: {
      ItemId: params.itemId,
      MediaSourceId: params.plan.mediaSourceId,
      PlaySessionId: params.plan.playSessionId,
      PositionTicks: msToTicks(params.positionMs),
    },
  });

  // Mata um transcode orfao caso o servidor nao tenha encerrado sozinho.
  if (params.plan.playMethod !== PlayMethod.DirectPlay) {
    try {
      await api.axiosInstance.delete(`${api.basePath}/Videos/ActiveEncodings`, {
        params: { deviceId: api.deviceInfo.id, playSessionId: params.plan.playSessionId },
      });
    } catch {
      // best-effort: o servidor tambem expira sozinho
    }
  }
};


/**
 * Busca o arquivo de legenda e devolve as cues ja parseadas.
 *
 * Nos mesmos buscamos e desenhamos: o caminho nativo depende de um flag de
 * acessibilidade do aparelho que o app nao tem permissao para ligar. Ver o
 * cabecalho de src/player/subtitles.ts.
 *
 * `transformResponse` identidade porque o axios tenta parsear como JSON pelo
 * content-type e devolveria o texto mastigado.
 */
export const fetchSubtitleCues = async (url: string): Promise<Cue[]> => {
  const api = getApi();
  // Timeout bem maior que o padrao: numa legenda EMBUTIDA o Jellyfin extrai
  // com ffmpeg na hora do pedido, e a primeira busca de um arquivo grande
  // passou de 15 s no aparelho. Depois disso o servidor serve do cache.
  const t0 = Date.now();
  const { data } = await api.axiosInstance.get(url, {
    responseType: 'text',
    transformResponse: [(raw: unknown) => raw],
    timeout: SUBTITLE_TIMEOUT_MS,
  });
  const t1 = Date.now();
  const cues = parseSubtitles(typeof data === 'string' ? data : String(data));
  const t2 = Date.now();
  // Medido separado de proposito: o parse roda na MESMA thread que alimenta o
  // hls.js. Se ele bloquear, o buffer atrasa e o audio sai de sincronia.
  say(`legendas: busca ${t1 - t0} ms, parse ${t2 - t1} ms`);
  say(`legendas: ${cues.length} cues de ${url.split("/").pop()?.split("?")[0]}`);
  if (cueCache.size >= CUE_CACHE_MAX) {
    // Descarta a mais antiga: o Map preserva a ordem de insercao.
    const maisAntiga = cueCache.keys().next().value;
    if (maisAntiga !== undefined) cueCache.delete(maisAntiga);
  }
  cueCache.set(url, cues);
  return cues;
};