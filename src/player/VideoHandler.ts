import { VideoPlayer } from '@amazon-devices/react-native-w3cmedia';
import Hls, { FetchLoader } from 'hls.js';

import { say } from '../debug/log';
import { installHlsShim } from './hlsShim';
import type { PlaybackPlan, SubtitleTrack } from '../api/playback';

const SEEK_INTERVAL_SECONDS = 10;
/** Quanto esperar o nativo soltar o pipeline antes de desistir. */
const DEINIT_TIMEOUT_MS = 3000;

// Medido: este aparelho recusa o master.m3u8 no modo URL com code 4, sempre.
// O codigo do caminho nativo fica porque a recusa e por modelo, nao por arquivo.
const TRY_NATIVE_HLS = false;
const NATIVE_HLS_TIMEOUT_MS = 10_000;

/**
 * Ver o comentario em startHls: espera longa; se o tempo estourar, UMA nova
 * tentativa depois de 10 s; erro HTTP (503 do servidor, 404, 500) nao se repete.
 *
 * 70 s de espera pelo primeiro byte: o primeiro segmento depois de play ou seek
 * num .strm leva bem mais de 5 s, e o servidor desiste sozinho aos 60 s com 503 -
 * esperando um pouco mais, a resposta dele chega antes do nosso timeout.
 */
const LOAD_POLICY = {
  maxTimeToFirstByteMs: 70_000,
  maxLoadTimeMs: 120_000,
  timeoutRetry: { maxNumRetry: 1, retryDelayMs: 10_000, maxRetryDelayMs: 10_000 },
  errorRetry: null,
};

/**
 * Serializa o que vier no evento de erro do nativo.
 *
 * `JSON.stringify` nao serve aqui: os objetos de erro do Vega guardam os
 * campos em `code_`/`message_`, que nao sao enumeraveis, e o dump sairia `{}`.
 */
const safeDump = (value: unknown): string => {
  if (value === null || value === undefined) return String(value);
  if (typeof value !== 'object') return String(value);
  const v = value as any;
  const code = v.code_ ?? v.code;
  const message = v.message_ ?? v.message;
  if (code !== undefined || message !== undefined) {
    return `{code=${code ?? ''} message=${message ?? ''}}`;
  }
  try {
    return JSON.stringify(value) ?? String(value);
  } catch {
    return String(value);
  }
};

export type PlayerCallbacks = {
  onReady: () => void;
  /** O aparelho recusou o container (MEDIA_ERR_SRC_NOT_SUPPORTED). */
  onSourceUnsupported: () => void;
  onBuffering: (buffering: boolean) => void;
  onEnded: () => void;
  onError: (message: string) => void;
  onTime: (currentSeconds: number) => void;
  /**
   * Quanto somar ao tempo do player para ter o tempo do FILME. Decidido ao ler
   * a playlist (ver `decideTimeline`); ate la, 0.
   */
  onTimeline?: (offsetSeconds: number) => void;
};

export class VideoHandler {
  private player: VideoPlayer | null = null;
  private plan: PlaybackPlan;
  private callbacks: PlayerCallbacks;
  private disposed = false;
  private hls: Hls | null = null;
  private usingNativeHls = false;
  private nativeHlsWatchdog: ReturnType<typeof setTimeout> | null = null;
  private timelineDecided = false;
  /** Ultimo segmento pedido ao servidor (ver FRAG_LOADING em startHls). */
  private lastFragSn: number | null = null;

  private get startSeconds(): number {
    return (this.plan.startPositionTicks ?? 0) / 10_000_000;
  }

  private get runtimeSeconds(): number {
    return (this.plan.runTimeTicks ?? 0) / 10_000_000;
  }

  /**
   * O stream comeca no inicio do filme ou no ponto de retomada?
   *
   * Depende do servidor, e mudou: com o Jellyfin 10.11.6 o transcode pedido com
   * StartTimeTicks COMECAVA no ponto de retomada (currentTime relativo). Com o
   * 10.11.11 a playlist HLS cobre o filme INTEIRO (medido: duration 5502 s num
   * filme de 1 h 32, currentTime 4 s apos "Continuar" em 1 h) - o filme tocava
   * do comeco e o relogio mostrava 1 h a mais. Em vez de supor, mede: compara a
   * duracao do stream com a do filme e com a do pedaco restante.
   *
   * Devolve true quando a linha do tempo e relativa (o stream ja comeca no ponto).
   */
  private decideTimeline(streamSeconds: number, origem: string): boolean {
    this.timelineDecided = true;
    const start = this.startSeconds;
    const runtime = this.runtimeSeconds;
    const relative =
      start > 0 &&
      runtime > 0 &&
      Number.isFinite(streamSeconds) &&
      streamSeconds > 0 &&
      Math.abs(streamSeconds - (runtime - start)) < Math.abs(streamSeconds - runtime);
    const offset = relative ? start : 0;
    say(
      `player: linha do tempo ${relative ? 'relativa' : 'absoluta'} (${origem}) · ` +
        `stream=${Math.round(streamSeconds)}s filme=${Math.round(runtime)}s inicio=${Math.round(start)}s`,
    );
    this.callbacks.onTimeline?.(offset);
    return relative;
  }

  constructor(plan: PlaybackPlan, callbacks: PlayerCallbacks) {
    this.plan = plan;
    this.callbacks = callbacks;
  }

  get instance(): VideoPlayer | null {
    return this.player;
  }

  async start(): Promise<void> {
    // Uma instancia por vez. Se sobrou alguma, destruir antes de criar a proxima.
    this.destroy();
    this.disposed = false;

    const player = new VideoPlayer();
    this.player = player;

    try {
      await player.initialize();
    } catch (err: any) {
      say(`player: initialize falhou: ${err?.message ?? err}`);
      this.callbacks.onError(String(err?.message ?? err));
      return;
    }

    if (this.disposed) {
      // A tela saiu enquanto o initialize corria.
      this.destroy();
      return;
    }

    this.attachListeners(player);
    // Volume e mute NUNCA foram definidos por nos, e os dois tem setter que vai
    // ao nativo (setVolumeLevel / muteAudio). O padrao do aparelho nao esta
    // documentado - se ele nasce mudo, o filme roda com imagem e sem som, que e
    // exatamente o sintoma. Definir explicitamente custa nada.
    try {
      player.muted = false;
      player.volume = 1;
      say(`player: audio · muted=${player.muted} volume=${player.volume}`);
    } catch (err: any) {
      say(`player: falha ao ajustar audio: ${err?.message ?? err}`);
    }

    player.autoplay = false;
    player.defaultSeekIntervalInSec = SEEK_INTERVAL_SECONDS;

    this.loadSubtitles(player);

    if (this.plan.kind === 'hls') {
      if (TRY_NATIVE_HLS) this.startNativeHls(player);
      else this.startHls(player);
    } else {
      // Direct play: modo URL nativo do Vega, sem MSE nenhum.
      player.src = this.plan.url;
      player.pause();
      player.load();
    }
    say(`player: ${this.plan.playMethod} · ${this.plan.container} · ${this.plan.kind}`);
  }


  /**
   * Caminho HLS. O hls.js anexa o MediaSource com
   * `media.src = URL.createObjectURL(ms)`; no Vega o setter de `src` reconhece o
   * prefixo `blob:///`, procura o MediaSource no registro global e roteia para
   * `srcObject`. Por isso o polyfill de URL precisa preservar `createObjectURL`.
   */
  /**
   * HLS pelo demuxer do aparelho, sem MSE. O setter de `src` entrega a URL
   * direto ao nativo; o GStreamer do Vega demuxa HLS por conta propria.
   */
  private startNativeHls(player: VideoPlayer) {
    this.usingNativeHls = true;
    player.src = this.plan.url;
    player.pause();
    player.load();
    say('player: HLS no modo URL nativo (sem MSE)');

    // O nativo pode simplesmente nao carregar, sem erro nenhum - por isso o
    // relogio, e nao so o tratamento de erro.
    this.nativeHlsWatchdog = setTimeout(() => {
      if (this.disposed || !this.usingNativeHls) return;
      say(`player: nativo nao carregou o HLS em ${NATIVE_HLS_TIMEOUT_MS} ms, caindo para hls.js`);
      this.fallbackToHlsJs();
    }, NATIVE_HLS_TIMEOUT_MS);
  }

  private clearNativeHlsWatchdog() {
    if (this.nativeHlsWatchdog !== null) {
      clearTimeout(this.nativeHlsWatchdog);
      this.nativeHlsWatchdog = null;
    }
  }

  private fallbackToHlsJs() {
    const player = this.player;
    if (!player || !this.usingNativeHls) return;
    this.usingNativeHls = false;
    this.clearNativeHlsWatchdog();
    try {
      player.pause();
    } catch {
      // o nativo pode ja ter derrubado o pipeline
    }
    this.startHls(player);
  }

  private startHls(player: VideoPlayer) {
    installHlsShim();

    const hls = new Hls({
      // Nao ha Web Workers no Vega.
      enableWorker: false,
      // Nao ha ReadableStream: forca leitura completa da resposta.
      progressive: false,
      // A Amazon recomenda fetch em vez de XHR para segmentos.
      loader: FetchLoader,
      // Legendas sao nossas (a superficie de CUE do Vega e documentada como lacuna).
      enableWebVTT: false,
      renderTextTracksNatively: false,
      // Folga de TEMPO generosa, teto de MEMORIA curto - sao 997 MB no aparelho
      // inteiro. Quem limita o consumo e maxBufferSize; maxBufferLength so diz
      // ate quantos segundos adiante vale a pena buscar.
      //
      // Estava em 20 s e era pouco: pedir uma legenda embutida faz o servidor
      // extrair com ffmpeg, o que MEDIMOS levar 23 s. Nesse intervalo o transcode
      // fica para tras, um buffer de 20 s esvazia e a reproducao engasga - era o
      // atraso de segundos no audio ao trocar de legenda.
      maxBufferLength: 60,
      maxMaxBufferLength: 120,
      maxBufferSize: 20 * 1000 * 1000,
      backBufferLength: 30,
      // Retomada: a playlist cobre o filme inteiro (ver decideTimeline), entao o
      // proprio hls.js comeca a baixar a partir do ponto salvo.
      startPosition: this.startSeconds > 0 ? this.startSeconds : -1,
      // Espera longa e no maximo UMA nova tentativa, em playlist e segmento.
      //
      // O primeiro segmento demora: retomar no meio do filme ja levou ~13 s ate o
      // primeiro byte, e um item do catalogo sob demanda pode levar mais de um
      // minuto. O padrao do hls.js desiste aos 10 s e REPETE o pedido - medido no
      // servidor: o mesmo -ss pedido 5x a cada 4-5 s. Aqui o pedido em andamento
      // nunca e cancelado para repetir o mesmo segmento antes do timeout; depois
      // dele, uma tentativa so. Falhou de novo: erro na tela com "Tentar de novo".
      manifestLoadPolicy: { default: LOAD_POLICY },
      playlistLoadPolicy: { default: LOAD_POLICY },
      fragLoadPolicy: { default: LOAD_POLICY },
    });
    this.hls = hls;

    // Prova barata, do lado do app, do que o servidor mede: cada segmento pedido
    // FORA de sequencia (inicio, seek, nova tentativa) e o que faz o servidor
    // abrir outro ffmpeg. Os pedidos sequenciais ficam fora do log.
    hls.on(Hls.Events.FRAG_LOADING, (_e, data: any) => {
      const sn = data?.frag?.sn;
      if (typeof sn !== 'number') return;
      const last = this.lastFragSn;
      this.lastFragSn = sn;
      if (last !== null && sn === last + 1) return;
      say(
        `hls: pedindo segmento ${sn}${sn === last ? ' DE NOVO' : ''} ` +
          `(inicio ${Math.round(data.frag.start ?? 0)}s)`,
      );
    });

    // A primeira playlist de nivel diz o tamanho do stream: e ai que se decide
    // se o tempo e absoluto ou relativo. Se for relativo (servidor antigo), o
    // stream ja comeca no ponto de retomada e o startPosition acima passaria do
    // fim: recomecar do zero do stream.
    hls.on(Hls.Events.LEVEL_LOADED, (_e, data: any) => {
      if (this.timelineDecided) return;
      const relative = this.decideTimeline(data?.details?.totalduration ?? 0, 'hls');
      if (relative) {
        hls.stopLoad();
        hls.startLoad(0);
      }
    });

    hls.on(Hls.Events.MANIFEST_PARSED, (_e, data: any) => {
      // O codec de audio do nivel diz se o servidor honrou o perfil: se vier
      // ac3/eac3 aqui, o MSE nao vai tocar e o filme roda mudo.
      const lvl: any = data?.levels?.[0] ?? {};
      say(
        `hls: manifest ok, ${data?.levels?.length ?? 0} niveis · ` +
          `video=${lvl.videoCodec ?? "?"} audio=${lvl.audioCodec ?? "?"} ` +
          `faixasDeAudio=${data?.audioTracks?.length ?? 0}`,
      );
    });
    // Diz quais SourceBuffers foram criados. Se nao aparecer um de audio aqui,
    // o problema e o pipeline de midia, nao o volume.
    hls.on(Hls.Events.BUFFER_CODECS, (_e, data: any) => {
      const tipos = Object.keys(data ?? {});
      say(
        `hls: buffers=${tipos.join(",") || "(nenhum)"} ` +
          tipos.map(t => `${t}:${data[t]?.codec ?? "?"}`).join(" "),
      );
    });

    hls.on(Hls.Events.ERROR, (_e, data: any) => {
      say(
        `hls: ERRO type=${data?.type} details=${data?.details} fatal=${data?.fatal} ` +
          `msg=${String(data?.error?.message ?? data?.reason ?? '').slice(0, 120)}`,
      );
      if (data?.fatal) {
        // Erro de MIDIA se recupera aqui mesmo (decoder local, nada vai ao
        // servidor). Erro de REDE nao se repete sozinho: no servidor de casa
        // cada novo pedido recria o ffmpeg. Quem decide tentar de novo e o usuario.
        if (data.type === Hls.ErrorTypes.MEDIA_ERROR) {
          hls.recoverMediaError();
        } else if (data.type === Hls.ErrorTypes.NETWORK_ERROR) {
          // A tela de erro oferece "Tentar de novo"; a uma tentativa automatica
          // (so por timeout) ja aconteceu antes de chegar aqui.
          this.callbacks.onError('O servidor não entregou o vídeo a tempo.');
        } else {
          this.callbacks.onError(`HLS ${data.details}`);
        }
      }
    });

    hls.attachMedia(player as any);
    hls.loadSource(this.plan.url);
    say('hls: attachMedia + loadSource');
  }

/** Faixa nativa devolvida pelo addTextTrack, por streamIndex. */
  private tracks = new Map<number, any>();

  /**
   * Anexa TODAS as faixas de texto ANTES do load(), como faz o app de exemplo
   * da Amazon.
   *
   * Antes eu anexava sob demanda, para evitar o que imaginei ser um problema:
   * um item com 30 legendas dispararia 30 downloads simultaneos num aparelho de
   * 1 GB. Nao ha evidencia de que isso aconteca - pelo modelo W3C uma faixa com
   * mode diferente de 'showing' nao e buscada - e o anexo sob demanda passou a
   * registrar faixas com o pipeline de midia ja rodando, que e justamente o que
   * o exemplo nao faz. Nao vale divergir da unica implementacao que se sabe
   * funcionar para otimizar um problema imaginario.
   */
  private loadSubtitles(_player: VideoPlayer) {
    const external = this.plan.subtitles.filter(t => t.delivery === "external").length;
    const burn = this.plan.subtitles.length - external;
    say(`player: ${external} legendas de texto, ${burn} de imagem`);
  }

  // --- eventos ---------------------------------------------------------------

  private onLoadedMetadata = () => {
    say('player: loadedmetadata');
    // Fora do hls.js (modo URL), a retomada e um seek depois dos metadados.
    const player = this.player;
    if (!this.hls && !this.timelineDecided && player) {
      const relative = this.decideTimeline(player.duration, 'url');
      if (!relative && this.startSeconds > 0) player.currentTime = this.startSeconds;
    }
    this.clearNativeHlsWatchdog();
    this.logAudioTracks();
    this.callbacks.onReady();
  };

  private onTimeUpdate = () => {
    const current = this.player?.currentTime ?? 0;
    this.callbacks.onTime(current);
    // No caminho direct play os eventos `seeked`/`playing` nao disparam de forma
    // confiavel (documentado no sample da Amazon), entao e o timeupdate que
    // desliga o spinner.
    this.callbacks.onBuffering(false);
  };

  private onEnded = () => {
    if (this.player?.ended) {
      say('player: fim do video');
      this.callbacks.onEnded();
    }
  };

  private onWaiting = () => this.callbacks.onBuffering(true);
  private onSeeking = () => this.callbacks.onBuffering(true);
  private onSeeked = () => this.callbacks.onBuffering(false);
  private onPlaying = () => this.callbacks.onBuffering(false);

  private onError = (event: any) => {
    // O formato do erro nao e o do DOM e varia; dumpar o que existe antes de
    // tentar interpretar.
    const target = event?.target;
    const candidates: Record<string, unknown> = {
      'event.error': event?.error,
      'event.message': event?.message,
      'target.error': target?.error,
      'target.mError': target?.mError,
      'target.mediaControlStateUtil.mError': target?.mediaControlStateUtil?.mError,
      'target.networkState': target?.networkState,
      'target.readyState': target?.readyState,
      'target.src': typeof target?.src === 'string' ? target.src.slice(0, 80) : undefined,
    };
    for (const [path, value] of Object.entries(candidates)) {
      if (value !== undefined && value !== null) {
        say(`player: ERRO[${path}] = ${safeDump(value)}`);
      }
    }
    if (event && typeof event === 'object') {
      say(`player: ERRO chaves do evento = ${Object.keys(event).join(',')}`);
    }
    if (target && typeof target === 'object') {
      const keys = Object.keys(target).filter(k => /err|state|src|media/i.test(k));
      say(`player: ERRO chaves relevantes do target = ${keys.join(',')}`);
    }

    const raw: any =
      target?.error ?? target?.mError ?? target?.mediaControlStateUtil?.mError ?? {};
    const message = String(raw?.message_ ?? raw?.message ?? 'sem mensagem');
    const code = raw?.code_ ?? raw?.code;

    // code 4 = MEDIA_ERR_SRC_NOT_SUPPORTED: o aparelho nao aceitou o container.
    // Num plano de direct play isso e recuperavel - basta pedir transcode. Foi
    // o que acontecia com todo mkv/mov da biblioteca.

    // O aparelho recusou o HLS no modo URL: o hls.js ainda pode dar conta.
    if (code === 4 && this.usingNativeHls) {
      say('player: nativo recusou o HLS, caindo para hls.js');
      this.fallbackToHlsJs();
      return;
    }

    if (code === 4 && this.plan.kind === 'direct') {
      say(`player: container ${this.plan.container} recusado, caindo para transcode`);
      this.callbacks.onSourceUnsupported();
      return;
    }

    let categoria = 'DESCONHECIDO';
    if (message.includes('not-negotiated')) categoria = 'FORMATO';
    else if (code === 2) categoria = 'REDE';
    else if (code === 3) categoria = 'DECODE';
    else if (code === 4) categoria = 'FORMATO';
    say(`player: ERRO ${categoria} code=${code} msg=${message}`);
    this.callbacks.onError(`${categoria}: ${message}`);
  };

  /**
   * Liga a faixa de audio.
   *
   * So REGISTRA o estado, de proposito. Cheguei a suspeitar que a faixa nascesse
   * desabilitada (o `enabled` tem setter que vai ao nativo, como o `mode` da
   * legenda), mas o audio voltou com os buffers separados de TS - entao nao ha
   * motivo para mexer no que ja funciona. O log fica porque a lista de faixas de
   * audio sera a base da futura selecao de idioma.
   */
  private logAudioTracks() {
    const faixas: any = (this.player as any)?.audioTracks;
    const total = faixas?.length ?? 0;
    if (total === 0) {
      say('player: nenhuma faixa de audio na lista');
      return;
    }

    for (let i = 0; i < total; i += 1) {
      const faixa = typeof faixas.item === 'function' ? faixas.item(i) : faixas[i];
      if (!faixa) continue;
      say(
        `player: audio[${i}] id=${faixa.id ?? "?"} lang=${faixa.language ?? "?"} ` +
          `enabled=${faixa.enabled}`,
      );
    }
  }

  private attachListeners(player: VideoPlayer) {
    player.addEventListener('loadedmetadata', this.onLoadedMetadata);
    player.addEventListener('timeupdate', this.onTimeUpdate);
    player.addEventListener('ended', this.onEnded);
    player.addEventListener('error', this.onError);
    player.addEventListener('waiting', this.onWaiting);
    player.addEventListener('seeking', this.onSeeking);
    player.addEventListener('seeked', this.onSeeked);
    player.addEventListener('playing', this.onPlaying);
  }

  private detachListeners(player: VideoPlayer) {
    player.removeEventListener('loadedmetadata', this.onLoadedMetadata);
    player.removeEventListener('timeupdate', this.onTimeUpdate);
    player.removeEventListener('ended', this.onEnded);
    player.removeEventListener('error', this.onError);
    player.removeEventListener('waiting', this.onWaiting);
    player.removeEventListener('seeking', this.onSeeking);
    player.removeEventListener('seeked', this.onSeeked);
    player.removeEventListener('playing', this.onPlaying);
  }

  // --- legendas ---------------------------------------------------------------

  /**
   * As faixas sao anexadas com addTextTrack() antes do load(). Ligar e desligar
   * e feito pelo `mode` do TextTrack, como manda a especificacao W3C:
   * 'showing' exibe, 'hidden' esconde mantendo os cues, 'disabled' descarta.
   */
  listTextTracks(): SubtitleTrack[] {
    return this.plan.subtitles;
  }

  // --- controles --------------------------------------------------------------

  attachSurface(handle: string) {
    this.player?.setSurfaceHandle(handle);
  }

  detachSurface(handle = '') {
    this.player?.clearSurfaceHandle(handle);
  }

  async play() {
    await this.player?.play();
  }

  pause() {
    this.player?.pause();
  }

  togglePlay(): boolean {
    if (!this.player) return false;
    if (this.player.paused) {
      void this.player.play();
      return true;
    }
    this.player.pause();
    return false;
  }

  get paused(): boolean {
    return this.player?.paused ?? true;
  }

  get currentTime(): number {
    return this.player?.currentTime ?? 0;
  }

  get duration(): number {
    const value = this.player?.duration ?? 0;
    return Number.isFinite(value) ? value : 0;
  }

  seekBy(seconds: number) {
    if (!this.player) return;
    const duration = this.duration;
    const next = Math.min(Math.max(this.player.currentTime + seconds, 0), duration || Infinity);
    this.player.currentTime = next;
  }

  seekTo(seconds: number) {
    if (!this.player) return;
    this.player.currentTime = Math.max(0, seconds);
  }

  /**
   * Destroi sincronamente. A ordem e a do sample e importa: pausar, soltar os
   * listeners e so entao deinitializeSync, que e quem libera o decoder nativo.
   */
  destroy(): void {
    this.clearNativeHlsWatchdog();
    this.disposed = true;
    const player = this.player;
    if (!player) return;
    this.player = null;

    try {
      if (this.hls) {
        try {
          this.hls.destroy();
        } catch (err: any) {
          say(`player: hls.destroy falhou: ${err?.message ?? err}`);
        }
        this.hls = null;
      }
      player.pause();
      this.detachListeners(player);
      player.clearSurfaceHandle('');
      player.clearCaptionViewHandle('');
      const status = player.deinitializeSync(DEINIT_TIMEOUT_MS);
      if (status !== 'success') {
        say(`player: deinitializeSync retornou ${status}`);
      }
    } catch (err: any) {
      say(`player: erro ao destruir: ${err?.message ?? err}`);
    }
  }
}
