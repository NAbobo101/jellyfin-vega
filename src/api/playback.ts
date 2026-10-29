import { getMediaInfoApi } from '@jellyfin/sdk/lib/utils/api/media-info-api';
import { getPlaystateApi } from '@jellyfin/sdk/lib/utils/api/playstate-api';
import { getUserLibraryApi } from '@jellyfin/sdk/lib/utils/api/user-library-api';
import { PlayMethod, SubtitleDeliveryMethod } from '@jellyfin/sdk/lib/generated-client/models';
import type {
  MediaSourceInfo,
  MediaStream,
} from '@jellyfin/sdk/lib/generated-client/models';

import { maxStreamingBitrate } from './bandwidth';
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
/** PlaybackInfo de item do catalogo: o servidor sonda o .strm antes de responder. */
const PLAYBACK_INFO_TIMEOUT_MS = 120_000;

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

export type AudioTrack = {
  /** Indice do stream no MediaSource - o que o servidor espera em AudioStreamIndex. */
  streamIndex: number;
  label: string;
  /** Codigo de 3 letras ("eng", "por"); vazio se o arquivo nao diz. */
  language: string;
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
  /** Escolhida pelo servidor pelas preferencias do usuario; null = sem legenda. */
  defaultSubtitleIndex: number | null;
  /**
   * Faixa de audio que o transcode usa: a da TranscodingUrl, que e a que o
   * ffmpeg do servidor recebe. Vai em todo relatorio - sem ela o /Sessions
   * mostrava AudioStreamIndex vazio, e e por ela que o servidor lembra a escolha
   * do usuario para o item (RememberAudioSelections).
   */
  audioStreamIndex: number | null;
  /** Faixas de audio da fonte. Trocar custa um PlaybackInfo e um transcode novos. */
  audioTracks: AudioTrack[];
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

/**
 * URL da legenda SEMPRE pela rota do servidor, montada aqui:
 *   /Videos/{itemId}/{mediaSourceId}/Subtitles/{indice}/0/Stream.srt
 *
 * Nao se usa o `DeliveryUrl` cru por dois motivos:
 *  - ele traz `ApiKey` na query, e a VPS grava URLs completas em log. A busca vai
 *    pelo axios do SDK, que ja manda o token no cabecalho Authorization;
 *  - no 10.11, para .srt de fonte remota (itens .strm do catalogo), ele as vezes
 *    devolve o CAMINHO local/remoto do arquivo, que o aparelho nao alcanca.
 */
const subtitleUrl = (basePath: string, itemId: string, mediaSourceId: string, index: number) =>
  `${basePath}/Videos/${itemId}/${mediaSourceId}/Subtitles/${index}/0/Stream.${SUB_FORMAT}`;

/** Legendas de texto: o servidor converte qualquer uma destas para SRT. */
const TEXT_SUBTITLE_CODECS = new Set([
  'srt', 'subrip', 'vtt', 'webvtt', 'ass', 'ssa', 'ttml', 'mov_text', 'text', 'sub', 'smi',
  // SAMI: a legenda do catalogo sob demanda chega assim (medido no item de teste).
  'sami',
]);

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
const collectSubtitles = (
  source: MediaSourceInfo,
  basePath: string,
  itemId: string,
  /** Sem DeliveryMethod (lista vinda do item, nao do PlaybackInfo): decide pelo codec. */
  byCodec = false,
): SubtitleTrack[] => {
  const streams = (source.MediaStreams ?? []).filter((s: MediaStream) => s.Type === 'Subtitle');
  const mediaSourceId = source.Id ?? itemId;

  return streams
    .map((s: MediaStream): SubtitleTrack | null => {
      const streamIndex = s.Index ?? -1;
      const flags = [s.IsDefault ? 'padrão' : null, s.IsForced ? 'forçada' : null].filter(Boolean);
      const base = s.DisplayTitle ?? s.Language ?? `Legenda ${streamIndex}`;
      const label = flags.length ? `${base} (${flags.join(', ')})` : base;

      const external = byCodec
        ? TEXT_SUBTITLE_CODECS.has((s.Codec ?? '').toLowerCase())
        : s.DeliveryMethod === SubtitleDeliveryMethod.External;
      if (external) {
        return {
          streamIndex,
          label,
          language: s.Language ?? '',
          delivery: 'external',
          url: subtitleUrl(basePath, itemId, mediaSourceId, streamIndex),
          mimeType: SUB_MIME,
        };
      }
      if (byCodec) {
        return { streamIndex, label: `${label} (embutida)`, language: s.Language ?? '', delivery: 'burn' };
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
  /**
   * Obrigatorio para as faixas valerem: o servidor so aplica AudioStreamIndex e
   * SubtitleStreamIndex quando o pedido traz o MediaSourceId da fonte
   * (MediaInfoHelper.SetDeviceSpecificData). Medido: sem ele, pedir o audio 2
   * de Succession T4E2 devolvia a TranscodingUrl com a faixa 1 e o ffmpeg
   * mapeava 0:1.
   */
  mediaSourceId?: string;
  /**
   * Era o fallback quando o container era recusado. Hoje direct play fica sempre
   * desligado (ver EnableDirectPlay abaixo), entao nao muda o pedido.
   */
  forceTranscode?: boolean;
}): Promise<PlaybackPlan> => {
  const api = getApi();
  const startPositionTicks = params.startPositionTicks ?? 0;
  const bitrate = await maxStreamingBitrate();

  let data;
  const t0 = Date.now();
  say(`playback: pedindo PlaybackInfo (item ${params.itemId.slice(0, 8)})`);
  try {
    ({ data } = await getMediaInfoApi(api).getPostedPlaybackInfo(
      {
        itemId: params.itemId,
        playbackInfoDto: {
          UserId: params.userId,
          DeviceProfile: createDeviceProfile({ maxStreamingBitrate: bitrate }),
          MaxStreamingBitrate: bitrate,
          StartTimeTicks: startPositionTicks,
          AudioStreamIndex: params.audioStreamIndex,
          SubtitleStreamIndex: params.subtitleStreamIndex,
          MediaSourceId: params.mediaSourceId,
          // Este aparelho nao toca nada direto (9 recusas em 9, ver deviceProfile.ts):
          // o app so toca a TranscodingUrl. O "DirectPlayError" que aparece nos
          // TranscodeReasons NAO e uma tentativa que falhou: e o rotulo padrao do
          // servidor quando nenhum DirectPlayProfile de video serve
          // (StreamBuilder.cs, GetVideoDirectPlayProfile), e ele ja vem nesta
          // resposta, antes de qualquer play. Estes flags nao o removem - o
          // MediaInfoHelper nao os repassa ao StreamBuilder -, mas deixam a
          // intencao explicita.
          EnableDirectPlay: false,
          EnableDirectStream: false,
          EnableTranscoding: true,
          AllowVideoStreamCopy: true,
          AllowAudioStreamCopy: true,
          AutoOpenLiveStream: true,
        },
      },
      // O primeiro PlaybackInfo de um item do catalogo sob demanda pode levar
      // mais de um minuto (o servidor sonda o .strm). Sem este timeout proprio
      // valeria o de 15 s do client.ts.
      { timeout: PLAYBACK_INFO_TIMEOUT_MS },
    ));
    // O id junto: e a prova de QUAL item teve o stream pedido (o proximo episodio
    // so pode aparecer aqui depois de confirmado).
    say(`playback: PlaybackInfo respondeu em ${Date.now() - t0} ms (item ${params.itemId.slice(0, 8)})`);
  } catch (err: any) {
    say(`playback: PlaybackInfo falhou em ${Date.now() - t0} ms (HTTP ${err?.response?.status ?? '-'})`);
    // 503: o servidor passou de 60 s preparando e bloqueou o item por 120 s.
    // NAO repetir: cada tentativa recria o ffmpeg.
    if (err?.response?.status === 503) {
      throw new Error('O servidor ainda está preparando este título. Tente de novo em 2 minutos.');
    }
    throw err;
  }

  // O Jellyfin reporta falha de negociacao como HTTP 200 com ErrorCode e sem
  // MediaSources - por isso a checagem explicita.
  const source = data.MediaSources?.[0];
  if (!source) {
    throw new Error(`servidor nao ofereceu stream (${data.ErrorCode ?? 'sem ErrorCode'})`);
  }

  const playSessionId = data.PlaySessionId ?? '';
  const subtitles = collectSubtitles(source, api.basePath, params.itemId);
  // Faixa que o SERVIDOR escolheu pelas preferencias do usuario (SubtitleMode e
  // SubtitleLanguagePreference). O app nao impoe escolha propria.
  const defaultSubtitleIndex =
    source.DefaultSubtitleStreamIndex != null && source.DefaultSubtitleStreamIndex >= 0
      ? source.DefaultSubtitleStreamIndex
      : null;

  // So TranscodingUrl. Nunca montar URL de video a mao nem usar MediaSource.Path:
  // nos itens .strm do catalogo o Path aponta para um endereco que so o servidor
  // alcanca. Direct play de video nao existe neste aparelho (9 recusas em 9 -
  // ver deviceProfile.ts), entao sem TranscodingUrl nao ha o que tocar.
  if (!source.TranscodingUrl) {
    throw new Error(
      `servidor nao ofereceu transcode (DirectPlay=${source.SupportsDirectPlay}, ` +
        `DirectStream=${source.SupportsDirectStream})`,
    );
  }

  // A TranscodingUrl ja vem pronta e com os parametros certos (e com a chave na
  // query - a unica excecao aceita, porque o servidor a monta assim).
  const url = api.basePath + source.TranscodingUrl;
  const isHls = source.TranscodingSubProtocol === 'hls' || url.includes('.m3u8');
  say(
    `playback: ${isHls ? 'HLS' : 'stream'} via transcode · container=${source.TranscodingContainer ?? '?'} · ` +
      `${(bitrate / 1e6).toFixed(1)} Mbit/s · legenda padrao=${defaultSubtitleIndex ?? 'nenhuma'} · ` +
      // Os motivos vem na propria TranscodingUrl, que e onde o log do servidor os le.
      `motivos=${decodeURIComponent(/[?&]TranscodeReasons=([^&]*)/.exec(url)?.[1] ?? '-')}`,
  );
  const audioTracks = (source.MediaStreams ?? [])
    .filter((s: MediaStream) => s.Type === 'Audio' && s.Index != null)
    .map(
      (s: MediaStream): AudioTrack => ({
        streamIndex: s.Index!,
        label: s.DisplayTitle ?? s.Language ?? `Áudio ${s.Index}`,
        language: s.Language ?? '',
      }),
    );
  // A faixa que o ffmpeg vai usar e a da TranscodingUrl; o pedido e o padrao da
  // fonte so valem se ela nao disser.
  const inUrl = Number(/[?&]AudioStreamIndex=(\d+)/.exec(url)?.[1] ?? NaN);
  const audioStreamIndex = Number.isFinite(inUrl)
    ? inUrl
    : params.audioStreamIndex ??
      source.DefaultAudioStreamIndex ??
      audioTracks[0]?.streamIndex ??
      null;
  say(
    `playback: audio=${audioStreamIndex ?? '-'}${params.audioStreamIndex != null ? ` (pedido ${params.audioStreamIndex})` : ''} ` +
      `de ${audioTracks.length} faixa(s)`,
  );

  return {
    url,
    kind: isHls ? 'hls' : 'direct',
    // Sempre Transcode: so tocamos a TranscodingUrl. Mandar DirectStream fazia o
    // servidor apagar o TranscodingInfo da sessao (SessionManager limpa quando
    // PlayMethod != Transcode) enquanto o ffmpeg seguia rodando.
    playMethod: PlayMethod.Transcode,
    playSessionId,
    mediaSourceId: source.Id ?? params.itemId,
    container: source.TranscodingContainer ?? 'ts',
    runTimeTicks: source.RunTimeTicks ?? 0,
    startPositionTicks,
    subtitles,
    defaultSubtitleIndex,
    audioStreamIndex,
    audioTracks,
  };
};

/**
 * Relista as legendas do item durante a reproducao, SEM novo PlaybackInfo (que
 * num item do catalogo sondaria o .strm de novo). No catalogo a legenda real
 * pode chegar depois do inicio do filme.
 */
export const refreshSubtitles = async (params: {
  itemId: string;
  mediaSourceId: string;
  userId: string;
}): Promise<SubtitleTrack[]> => {
  const api = getApi();
  const { data } = await getUserLibraryApi(api).getItem({
    itemId: params.itemId,
    userId: params.userId,
  });
  const source =
    data.MediaSources?.find(s => s.Id === params.mediaSourceId) ?? data.MediaSources?.[0];
  if (!source) return [];
  return collectSubtitles(source, api.basePath, params.itemId, true);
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
  subtitleStreamIndex?: number | null;
};

const commonInfo = ({ itemId, plan, positionMs, paused, subtitleStreamIndex }: ReportBase) => ({
  ItemId: itemId,
  MediaSourceId: plan.mediaSourceId,
  PlaySessionId: plan.playSessionId,
  PositionTicks: msToTicks(positionMs),
  PlayMethod: plan.playMethod,
  IsPaused: paused ?? false,
  IsMuted: false,
  CanSeek: true,
  AudioStreamIndex: plan.audioStreamIndex ?? undefined,
  // -1 = sem legenda, como o jellyfin-web manda.
  SubtitleStreamIndex: subtitleStreamIndex ?? -1,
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

/**
 * O PlaybackStopInfo do servidor so tem item, fonte, sessao de play e posicao:
 * PlayMethod, faixas e pausa nao existem nele (MediaBrowser.Model/Session/
 * PlaybackStopInfo.cs). O estado completo vai no Playing e nos Progress.
 */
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
export const fetchSubtitleCues = async (url: string, fresh = false): Promise<Cue[]> => {
  const api = getApi();
  // "Recarregar legendas": no catalogo o arquivo pode ter mudado no servidor.
  if (fresh) cueCache.delete(url);
  const cached = cueCache.get(url);
  if (cached) return cached;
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