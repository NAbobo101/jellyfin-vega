import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Animated,
  Image,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from 'react-native';
import {
  KeplerVideoSurfaceView,
} from '@amazon-devices/react-native-w3cmedia';
import {
  TVFocusGuideView,
  useKeplerAppStateManager,
  useTVEventHandler,
  type HWEvent,
} from '@amazon-devices/react-native-kepler';
import { useNavigation, useRoute } from '@amazon-devices/react-navigation__native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { BaseItemDto } from '@jellyfin/sdk/lib/generated-client/models';

import { episodeCode, fetchItem } from '../api/library';
import { fetchAutoplay, fetchNextEpisode, fetchSegments } from '../api/segments';
import { setPlayed } from '../api/userData';
import {
  planPlayback,
  reportProgress,
  reportStart,
  reportStopped,
  msToTicks,
  ticksToMs,
  fetchSubtitleCues,
  hasCachedCues,
  refreshSubtitles,
} from '../api/playback';
import type { AudioTrack, PlaybackPlan, SubtitleTrack } from '../api/playback';
import { say, sayMem } from '../debug/log';
import type { Nav, ScreenRoute } from '../navigation';
import { Focusable } from '../components/Focusable';
import { SubtitleMenu, formatDelay } from '../components/SubtitleMenu';
import { VideoHandler } from '../player/VideoHandler';
import { SubtitleOverlay } from '../player/SubtitleOverlay';
import { publishTime } from '../player/timeBus';
import type { Cue } from '../player/subtitles';
import { pickAudioIndex } from '../player/tracks';
import {
  SKIPPABLE,
  SKIPPED_LABEL,
  SKIP_LABEL,
  UNDO_LABEL,
  episodeTag,
  nextAutoRun,
  nextTriggerAt,
  shouldAskStillWatching,
  skippableAt,
  type Segment,
  type SegmentKind,
} from '../player/segments';
import { NextUpCard, SkipOverlay } from '../player/SegmentOverlays';
import { icons, type IconName } from '../assets';
import { Fade } from '../components/Fade';
import { skipKeyOf, usePlaybackPrefs } from '../store/playbackPrefs';
import { useSession } from '../store/session';
import { colors, font, spacing } from '../theme';

/** Atraso antes do goBack: da tempo do decoder nativo soltar de verdade. */
const BACK_DELAY_MS = 700;
/** Controles somem apos este tempo sem atividade. */
const CONTROLS_TIMEOUT_MS = 5000;
/** Reinicio do timer dos controles e throttled, senao o repeat do D-pad martela. */
const CONTROLS_THROTTLE_MS = 3000;
const PROGRESS_REPORT_MS = 10_000;
const SEEK_STEP_SECONDS = 10;
/**
 * Scrubbing: as teclas so movem a barra e o tempo na tela; o player recebe UM
 * seek, para o alvo final, este tempo depois da ultima tecla. Cada seek fora do
 * trecho ja transcodificado mata o ffmpeg do servidor e abre outro - medido:
 * segurar "voltar" virava um seek por passo, 297 ffmpeg em 4 h, pico de 42/min.
 */
const SEEK_COMMIT_MS = 700;
/** O seek "chegou" quando o tempo do player fica a menos disto do alvo. */
const SEEK_LANDED_SECONDS = 3;
/** Passo da sincronia da legenda (direcional esquerda/direita). */
const SYNC_STEP_SECONDS = 0.25;
/** A barra de sincronia some sozinha depois deste tempo sem tecla. */
const SYNC_IDLE_MS = 8000;
/** O botao de pular (e o aviso do pulo automatico) some sozinho depois disto. */
const SKIP_VISIBLE_MS = 8000;
/** Contagem do autoplay no cartao do proximo episodio. */
const NEXT_COUNTDOWN_SECONDS = 10;
const EVENT_KEY_DOWN = 0;

// --- HUD (visual "streaming", o mesmo do jellyfin-web do servidor) ------------------
/** Mostrar/esconder o HUD: opacidade + deslize vertical. */
const HUD_ANIM_MS = 250;
/** Deslize do HUD ao esconder, em dp (1.2em no web). */
const HUD_SLIDE = 16;
/** Degrade preto de baixo para cima: 92% -> 65% (30%) -> 25% (65%) -> transparente. */
const HUD_FADE = [
  [0, 0.92],
  [0.3, 0.65],
  [0.65, 0.25],
  [1, 0],
] as const;
/** Progresso assistido: vermelho. Buffer e trilho em branco translucido. */
const BAR_PLAYED = '#e50914';
/** Espessura da barra em repouso e durante o scrubbing (0.28em e 0.55em no web). */
const BAR_HEIGHT = 4;
const BAR_HEIGHT_ACTIVE = 8;
/** Bolinha vermelha com contorno branco: so aparece no scrubbing. */
const KNOB_SIZE = 14;
/** Balao com o tempo-alvo acima da bolinha. */
const BUBBLE_WIDTH = 64;

/**
 * Fim do buffer do player em torno de `t` (tempo de STREAM). Le o
 * `buffered` do VideoPlayer, o mesmo que o hls.js consulta; qualquer falha
 * devolve `t` (a faixa do buffer so nao aparece).
 */
const bufferedEndAt = (handler: VideoHandler | null, t: number): number => {
  try {
    const ranges = (handler?.instance as any)?.buffered;
    if (!ranges) return t;
    for (let i = 0; i < ranges.length; i++) {
      if (ranges.start(i) <= t + 0.5 && t <= ranges.end(i)) return ranges.end(i);
    }
  } catch {
    // sem buffer legivel: sem faixa
  }
  return t;
};

/** "Termina às 21:43": agora + o que falta. */
const endsAtLabel = (remainingSeconds: number) => {
  const d = new Date(Date.now() + remainingSeconds * 1000);
  return `Termina às ${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`;
};

const MOVIE_SKIPPABLE: SegmentKind[] = [...SKIPPABLE, 'Outro'];

type SkipState = { segment: Segment; mode: 'ask' | 'skipped' };
type CardState = { kind: 'next' | 'still' };

/**
 * "Turkish", "PT-BR 5.1": o comeco do DisplayTitle do servidor, que segue com
 * codec, canais e "Padrao" separados por " - ". Cabe na linha do menu.
 */
const audioShortLabel = (track?: AudioTrack) => track?.label.split(' - ')[0];

const formatTime = (seconds: number) => {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const total = Math.floor(seconds);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const mm = h > 0 ? String(m).padStart(2, '0') : String(m);
  return `${h > 0 ? `${h}:` : ''}${mm}:${String(s).padStart(2, '0')}`;
};

export const Player = () => {
  const navigation = useNavigation<Nav>();
  const { params } = useRoute<ScreenRoute<'Player'>>();
  const userId = useSession(s => s.userId)!;
  const queryClient = useQueryClient();
  const { width, height } = useWindowDimensions();

  const [ready, setReady] = useState(false);
  const [buffering, setBuffering] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [paused, setPaused] = useState(false);
  const [position, setPosition] = useState(0);
  /** Fim do buffer, em tempo de filme (so atualizado com o HUD na tela). */
  const [bufferedEnd, setBufferedEnd] = useState(0);
  /**
   * Barra "em foco": depois de um ← → ela engrossa e mostra a bolinha e o balao,
   * ate o HUD esconder (o equivalente ao foco no slider do web).
   */
  const [scrubbingUi, setScrubbingUi] = useState(false);
  const [controlsVisible, setControlsVisible] = useState(true);
  const [subtitleMenu, setSubtitleMenu] = useState(false);
  const [subtitleStream, setSubtitleStream] = useState<number | null>(null);
  const [cues, setCues] = useState<Cue[]>([]);
  const [subtitleLoading, setSubtitleLoading] = useState(false);
  // Faixas de legenda: comecam com as do PlaybackInfo e podem ser relistadas
  // durante o filme ("Recarregar legendas" - no catalogo a legenda chega depois).
  const [tracks, setTracksState] = useState<SubtitleTrack[]>([]);
  const tracksRef = useRef<SubtitleTrack[]>([]);
  const setTracks = useCallback((next: SubtitleTrack[]) => {
    tracksRef.current = next;
    setTracksState(next);
  }, []);
  // Faixas de audio do plano e a que esta tocando. Trocar custa um PlaybackInfo
  // e um transcode novos (o servidor so transcodifica uma faixa de audio).
  const [audioTracks, setAudioTracks] = useState<AudioTrack[]>([]);
  const [audioStream, setAudioStream] = useState<number | null>(null);
  /** Faixa PEDIDA: escolha do usuario ou herdada do episodio anterior. null = a do servidor. */
  const audioStreamRef = useRef<number | null>(null);
  /** Idioma dessa escolha: vai para o proximo episodio. */
  const audioLangRef = useRef<string | null>(null);
  /** O menu do ↑ mostra as legendas ou, pela linha "Audio", as faixas de audio. */
  const [menuKind, setMenuKind] = useState<'subtitles' | 'audio'>('subtitles');
  // Sincronia da legenda em segundos (+ = legenda mais tarde), ajustada pelo
  // usuario e lembrada POR TITULO no aparelho: o arquivo de legenda do catalogo
  // pode ser de outra edicao do filme, e so quem assiste sabe quanto corrigir.
  const delayKey = `jf:subDelay:${params.id}`;
  const [subDelay, setSubDelayState] = useState(0);
  const subDelayRef = useRef(0);
  const [syncMode, setSyncMode] = useState(false);
  const syncModeRef = useRef(false);
  const syncTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    AsyncStorage.getItem(delayKey)
      .then(saved => {
        const n = saved != null ? Number(saved) : NaN;
        if (Number.isFinite(n)) {
          subDelayRef.current = n;
          setSubDelayState(n);
        }
      })
      .catch(() => {});
  }, [delayKey]);

  const changeDelay = useCallback(
    (step: number) => {
      const next = Math.max(-60, Math.min(60, Math.round((subDelayRef.current + step) * 100) / 100));
      subDelayRef.current = next;
      setSubDelayState(next);
      void AsyncStorage.setItem(delayKey, String(next)).catch(() => {});
      say(`legendas: sincronia ${formatDelay(next)}`);
    },
    [delayKey],
  );

  const closeSync = useCallback(() => {
    syncModeRef.current = false;
    setSyncMode(false);
    if (syncTimer.current) clearTimeout(syncTimer.current);
  }, []);

  const armSync = useCallback(() => {
    if (syncTimer.current) clearTimeout(syncTimer.current);
    syncTimer.current = setTimeout(closeSync, SYNC_IDLE_MS);
  }, [closeSync]);
  useEffect(
    () => () => {
      if (syncTimer.current) clearTimeout(syncTimer.current);
    },
    [],
  );

  // Segundos esperando o primeiro quadro, para a tela "Preparando".
  const [waitedSeconds, setWaitedSeconds] = useState(0);
  const waitedRef = useRef(0);
  useEffect(() => {
    if (ready) return;
    const t0 = Date.now();
    const timer = setInterval(() => {
      waitedRef.current = Math.round((Date.now() - t0) / 1000);
      setWaitedSeconds(waitedRef.current);
    }, 1000);
    return () => clearInterval(timer);
  }, [ready]);

  // Segundos parado esperando segmento DEPOIS do primeiro quadro (seek, rede):
  // o primeiro segmento apos um seek num .strm leva bem mais de 5 s.
  const [stallSeconds, setStallSeconds] = useState(0);
  useEffect(() => {
    if (!ready || !buffering) {
      setStallSeconds(0);
      return;
    }
    const t0 = Date.now();
    const timer = setInterval(() => setStallSeconds(Math.round((Date.now() - t0) / 1000)), 1000);
    return () => clearInterval(timer);
  }, [ready, buffering]);

  // O useTVEventHandler do Kepler registra a callback uma vez e o closure nao ve
  // as atualizacoes de estado, entao o menu vive em refs.
  //
  // As refs sao atualizadas SOMENTE aqui, nunca com `ref.current = state` no
  // corpo do componente: um render disparado por outra coisa (o timer dos
  // controles, por exemplo) reverteria a ref para o estado antigo, e o cursor
  // voltava para zero entre a seta e o OK.
  const menuOpenRef = useRef(false);
  const subtitleStreamRef = useRef<number | null>(null);
  // Espelhado por efeito, NUNCA no corpo do componente: qualquer render
  // reverteria a ref antes de o callback antigo le-la.
  const controlsVisibleRef = useRef(true);
  const pausedRef = useRef(false);
  /**
   * Quanto o stream atual esta adiantado em relacao ao inicio do filme.
   *
   * Com o Jellyfin 10.11.6, um transcode pedido com `StartTimeTicks` COMECAVA
   * naquele ponto e o `currentTime` voltava a zero. Com o 10.11.11 a playlist HLS
   * cobre o filme inteiro e o offset e zero - supor o comportamento antigo fazia o
   * filme tocar do inicio com o relogio uma hora adiantado. Quem decide e o
   * VideoHandler, medindo a playlist (`onTimeline`). Sem o offset certo, o
   * progresso e gravado errado no servidor e a legenda - cujas cues tem tempo
   * absoluto - sai de sincronia pelo tamanho exato do salto.
   */
  const streamOffsetRef = useRef(0);

  /**
   * Abrir o seletor pausa o filme; fechar retoma.
   *
   * Escolher uma legenda embutida faz o servidor extrai-la com ffmpeg, o que
   * medimos levar 23 s. Com o filme rodando, o transcode fica para tras, o
   * buffer esvazia e o audio sai de sincronia. Parado, nada disso acontece - e
   * de quebra da tempo de ler a lista sem perder cena.
   *
   * `pausadoPeloMenu` existe para nao atropelar o usuario: se ELE ja tinha
   * pausado antes de abrir, continua pausado ao fechar.
   */
  const pausadoPeloMenuRef = useRef(false);

  // --- trechos: pular introducao/resumo/previa -----------------------------------
  /** Buscados UMA vez por montagem, em paralelo ao PlaybackInfo. Vazio = sem botao. */
  const segmentsRef = useRef<Segment[]>([]);
  /** Trechos cujo botao ja apareceu (ou ja pulados): nao voltam no mesmo trecho. */
  const dismissedRef = useRef(new Set<string>());
  /** Trechos que o usuario preferiu assistir ao desfazer o pulo automatico. */
  const keepRef = useRef(new Set<string>());
  const [skip, setSkipState] = useState<SkipState | null>(null);
  const skipRef = useRef<SkipState | null>(null);
  const skipTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const hideSkip = useCallback((why: string | null) => {
    if (skipTimerRef.current) clearTimeout(skipTimerRef.current);
    skipTimerRef.current = null;
    if (!skipRef.current) return;
    if (why) say(`segmento: botao sumiu (${why})`);
    skipRef.current = null;
    setSkipState(null);
  }, []);

  const showSkip = useCallback(
    (next: SkipState) => {
      if (skipTimerRef.current) clearTimeout(skipTimerRef.current);
      skipRef.current = next;
      setSkipState(next);
      skipTimerRef.current = setTimeout(() => hideSkip('8 s'), SKIP_VISIBLE_MS);
    },
    [hideSkip],
  );

  // --- proximo episodio ------------------------------------------------------------
  /** So metadados, da lista de episodios. O stream do proximo so e pedido depois de confirmado. */
  const nextRef = useRef<BaseItemDto | null>(null);
  const [nextEpisode, setNextEpisode] = useState<BaseItemDto | null>(null);
  const [autoplay, setAutoplay] = useState(false);
  const autoplayRef = useRef(false);
  const [card, setCardState] = useState<CardState | null>(null);
  const cardRef = useRef<CardState | null>(null);
  /** O cartao ja apareceu neste trecho final; rearma se o usuario voltar para antes do gatilho. */
  const cardDoneRef = useRef(false);
  const [countdown, setCountdown] = useState(NEXT_COUNTDOWN_SECONDS);
  const countdownRef = useRef(NEXT_COUNTDOWN_SECONDS);
  /** Alguma tecla neste episodio? Zera a conta do "Ainda esta assistindo?". */
  const interactedRef = useRef(false);
  /** Trocando de episodio (ou saindo pelos creditos do filme): teclas e trechos param. */
  const advancingRef = useRef(false);
  /** Quantos episodios seguidos entraram por autoplay ate este. */
  const autoRun = params.autoRun ?? 0;

  const closeCard = useCallback((why: string | null) => {
    if (!cardRef.current) return;
    if (why) say(`proximo: cancelado (${why})`);
    cardRef.current = null;
    setCardState(null);
  }, []);

  const openMenu = useCallback(() => {
    hideSkip('menu');
    menuOpenRef.current = true;
    setSubtitleMenu(true);
    if (!pausedRef.current) {
      pausadoPeloMenuRef.current = true;
      pausedRef.current = true;
      setPaused(true);
      handlerRef.current?.pause();
    }
  }, [hideSkip]);

  /** `manterPausado` para quando a legenda escolhida ainda esta carregando. */
  const closeMenu = useCallback((manterPausado = false) => {
    menuOpenRef.current = false;
    setSubtitleMenu(false);
    setMenuKind('subtitles');
    if (manterPausado) return;
    if (pausadoPeloMenuRef.current) {
      pausadoPeloMenuRef.current = false;
      pausedRef.current = false;
      setPaused(false);
      void handlerRef.current?.play();
    }
  }, []);

  const handlerRef = useRef<VideoHandler | null>(null);
  const planRef = useRef<PlaybackPlan | null>(null);
  const positionRef = useRef(0);
  const surfaceRef = useRef<string | null>(null);
  const leavingRef = useRef(false);

  const item = useQuery({
    queryKey: ['item', params.id],
    queryFn: () => fetchItem(params.id, userId),
  });
  const itemRef = useRef(item.data);
  itemRef.current = item.data;

  // O nativo dispara onSurfaceViewCreated mais de uma vez; sem guarda o play()
  // sai duas vezes e o aparelho abre dois pipelines de decodificacao.
  const startedRef = useRef(false);

  // --- controles: mostrar/ocultar por atividade -------------------------------
  const hideTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const throttling = useRef(false);

  const scheduleHide = useCallback(() => {
    if (hideTimer.current) clearTimeout(hideTimer.current);
    hideTimer.current = setTimeout(() => setControlsVisible(false), CONTROLS_TIMEOUT_MS);
  }, []);

  const pokeControls = useCallback(() => {
    setControlsVisible(true);
    if (throttling.current) return;
    throttling.current = true;
    scheduleHide();
    setTimeout(() => {
      throttling.current = false;
    }, CONTROLS_THROTTLE_MS);
  }, [scheduleHide]);

  /**
   * Alterna pausa.
   *
   * Sumiu quando tirei a interpretacao da tecla central do handler - a
   * remocao era certa para o menu de legendas, mas levou o pause junto e
   * ninguem percebeu porque o estado `paused` continuou existindo.
   */
  // --- relatorios ao servidor ---------------------------------------------------
  // O servidor depende deles: os jobs pesados so esperam quando veem alguem em
  // /Sessions, o catalogo sob demanda segura o torrent enquanto o item e
  // assistido, a retomada so salva posicao com progresso, e o Stopped libera o
  // transcode. Por isso: Playing assim que ha sessao, Progress a cada 10 s E em
  // pausa/seek/troca de legenda, Stopped ao sair POR QUALQUER caminho.
  const stoppedRef = useRef(false);
  const lastReportRef = useRef(0);

  const reportNow = useCallback(() => {
    const plan = planRef.current;
    if (!plan || stoppedRef.current) return;
    const now = Date.now();
    // O direcional repete rapido: um relatorio por segundo basta.
    if (now - lastReportRef.current < 1000) return;
    lastReportRef.current = now;
    void reportProgress({
      itemId: params.id,
      plan,
      positionMs: positionRef.current * 1000,
      paused: pausedRef.current,
      subtitleStreamIndex: subtitleStreamRef.current,
    }).catch(() => {});
  }, [params.id]);

  // Posicao salva e "assistido" mudaram no servidor: Detalhes, Home e
  // "Continuar assistindo" precisam reler. Sem isso mostravam o estado de
  // ANTES do play (medido: "Assistir" em vez de "Continuar · 6%").
  const refreshLists = useCallback(() => {
    for (const key of ['item', 'resume', 'nextUp', 'seriesNextUp', 'episodes', 'latest']) {
      void queryClient.invalidateQueries({ queryKey: [key] });
    }
  }, [queryClient]);

  /**
   * Stopped uma vez so, venha de Voltar, fim do filme, erro ou segundo plano.
   * Devolve a promessa para quem precisa da ordem (proximo episodio: Stopped
   * antes de marcar assistido e antes do PlaybackInfo novo).
   */
  const stopReport = useCallback(
    /** `refresh: false`: quem chama ainda vai marcar assistido e relê as listas depois. */
    (refresh = true): Promise<void> => {
      const plan = planRef.current;
      if (!plan || stoppedRef.current) return Promise.resolve();
      stoppedRef.current = true;
      return reportStopped({ itemId: params.id, plan, positionMs: positionRef.current * 1000 })
        .catch(() => {})
        .finally(() => {
          if (refresh) refreshLists();
        });
    },
    [params.id, refreshLists],
  );

  const togglePause = useCallback(() => {
    const handler = handlerRef.current;
    if (!handler) return;
    pokeControls();
    const proximo = !pausedRef.current;
    pausedRef.current = proximo;
    setPaused(proximo);
    if (proximo) handler.pause();
    else void handler.play();
    lastReportRef.current = 0;
    reportNow();
  }, [pokeControls, reportNow]);

  // --- seek com debounce ----------------------------------------------------------
  /** Alvo do scrubbing ainda NAO enviado ao player (tempo de filme). */
  const scrubTargetRef = useRef<number | null>(null);
  const seekTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** Alvo ja enviado, esperando o player chegar: e ai que sai o Progress do seek. */
  const landingRef = useRef<number | null>(null);

  const commitSeek = useCallback(() => {
    seekTimerRef.current = null;
    const target = scrubTargetRef.current;
    scrubTargetRef.current = null;
    const handler = handlerRef.current;
    if (target == null || !handler) return;
    landingRef.current = target;
    say(`player: seek para ${target.toFixed(1)}s`);
    handler.seekTo(target - streamOffsetRef.current);
  }, []);

  /**
   * Uma tecla de avancar/voltar: move so a barra e o tempo na tela. Teclas que
   * chegam com um seek pendente trocam o alvo e reiniciam a espera - nenhum
   * pedido novo ao player (nem ao servidor) ate SEEK_COMMIT_MS sem tecla.
   */
  const scrub = useCallback(
    (delta: number) => {
      pokeControls();
      const runtimeSeconds = ticksToMs(planRef.current?.runTimeTicks ?? 0) / 1000;
      const end = runtimeSeconds || handlerRef.current?.duration || 0;
      const base = scrubTargetRef.current ?? landingRef.current ?? positionRef.current;
      const target = Math.max(0, end > 0 ? Math.min(base + delta, end - 1) : base + delta);
      scrubTargetRef.current = target;
      setPosition(target);
      setScrubbingUi(true);
      if (seekTimerRef.current) clearTimeout(seekTimerRef.current);
      seekTimerRef.current = setTimeout(commitSeek, SEEK_COMMIT_MS);
    },
    [pokeControls, commitSeek],
  );

  /**
   * Barra de sincronia: fecha o menu (o filme volta a rodar, e e assim que se
   * calibra - vendo a fala e a legenda juntas) e passa ← → para o ajuste.
   */
  const openSync = useCallback(() => {
    closeMenu();
    syncModeRef.current = true;
    setSyncMode(true);
    setControlsVisible(false);
    armSync();
  }, [closeMenu, armSync]);

  // --- saida ------------------------------------------------------------------
  const leave = useCallback(() => {
    if (leavingRef.current) return true;
    leavingRef.current = true;

    // Um scrubbing ainda pendente morre aqui: sair nao pode virar um seek.
    if (seekTimerRef.current) clearTimeout(seekTimerRef.current);
    scrubTargetRef.current = null;

    const handler = handlerRef.current;
    stopReport();
    handler?.destroy();
    handlerRef.current = null;

    // O decoder precisa de um instante para soltar; sair na hora deixa a proxima
    // reproducao com tela preta e so audio.
    setTimeout(() => {
      navigation.goBack();
      sayMem('Player saida');
    }, BACK_DELAY_MS);
    return true;
  }, [navigation, stopReport]);

  // --- trechos e proximo episodio: acoes ---------------------------------------------
  /** Duracao do filme inteiro. Item do catalogo vem SEM RunTimeTicks nos metadados: a do stream vale. */
  const runtimeSeconds = useCallback(
    () => ticksToMs(planRef.current?.runTimeTicks ?? 0) / 1000 || handlerRef.current?.duration || 0,
    [],
  );

  /**
   * Um seek so, pelo mesmo caminho do scrubbing: o pendente morre aqui e o alvo
   * vai direto ao player. A espera longa e a uma tentativa do hls.js continuam
   * valendo - nada aqui repete pedido.
   */
  const seekOnce = useCallback(
    (target: number) => {
      if (seekTimerRef.current) clearTimeout(seekTimerRef.current);
      seekTimerRef.current = null;
      scrubTargetRef.current = target;
      setPosition(target);
      commitSeek();
    },
    [commitSeek],
  );

  const skipSegment = useCallback(
    (seg: Segment, origem: 'OK' | 'auto') => {
      if (!handlerRef.current || leavingRef.current) return;
      say(`segmento: pulando ${seg.kind} para ${seg.end.toFixed(1)}s (${origem})`);
      seekOnce(seg.end);
      if (origem === 'auto') showSkip({ segment: seg, mode: 'skipped' });
      else hideSkip(null);
    },
    [seekOnce, showSkip, hideSkip],
  );

  /** "Pular creditos" de filme: leva ao fim - Stopped, assistido e sai. */
  const finishMovie = useCallback(() => {
    if (leavingRef.current || advancingRef.current) return;
    advancingRef.current = true;
    hideSkip(null);
    say('segmento: pulando creditos do filme (fim)');
    handlerRef.current?.pause();
    void (async () => {
      await stopReport(false);
      try {
        await setPlayed(params.id, userId, true);
        say('segmento: filme marcado como assistido');
      } catch (err: any) {
        say(`segmento: falha ao marcar como assistido (HTTP ${err?.response?.status ?? '-'})`);
      }
      refreshLists();
      leave();
    })();
  }, [hideSkip, stopReport, params.id, userId, refreshLists, leave]);

  /** OK no botao. Um OK so: a repeticao do controle chega com o botao ja fechado. */
  const pressSkip = useCallback(() => {
    const current = skipRef.current;
    if (!current) return;
    const seg = current.segment;
    if (current.mode === 'skipped') {
      // Desfaz o pulo automatico: volta ao inicio, e este trecho nao pula mais sozinho.
      keepRef.current.add(seg.id);
      hideSkip(null);
      say(`segmento: voltando ao inicio de ${seg.kind} (${seg.start.toFixed(1)}s)`);
      seekOnce(seg.start);
      return;
    }
    if (seg.kind === 'Outro') {
      finishMovie();
      return;
    }
    skipSegment(seg, 'OK');
  }, [hideSkip, seekOnce, finishMovie, skipSegment]);

  /**
   * Vai para o proximo episodio, NESTA ordem: Stopped do atual com a posicao
   * real; assistido, se ja passou do inicio dos creditos (sem isso o "Proximo" e
   * o "Continuar assistindo" do servidor ficam errados); e so entao uma tela
   * nova, que pede o PlaybackInfo do proximo - antes disto ele nunca e pedido
   * (num .strm, o PlaybackInfo dispara o download).
   */
  const advance = useCallback(
    async (origem: 'autoplay' | 'botao' | 'continuar') => {
      const next = nextRef.current;
      if (!next?.Id || advancingRef.current || leavingRef.current) return;
      advancingRef.current = true;
      leavingRef.current = true;
      closeCard(null);
      hideSkip(null);
      if (seekTimerRef.current) clearTimeout(seekTimerRef.current);
      scrubTargetRef.current = null;

      const pos = positionRef.current;
      const trigger = nextTriggerAt(segmentsRef.current, runtimeSeconds());
      const run = origem === 'autoplay' ? nextAutoRun(autoRun, interactedRef.current) : 0;
      say(`proximo: avancando (${origem}) -> ${next.Id.slice(0, 8)} em ${pos.toFixed(1)}s, autoRun=${run}`);
      handlerRef.current?.pause();

      await stopReport(false);
      say('proximo: Stopped do atual enviado');
      if (trigger != null && pos >= trigger) {
        try {
          await setPlayed(params.id, userId, true);
          say('proximo: marcado como assistido');
        } catch (err: any) {
          say(`proximo: falha ao marcar como assistido (HTTP ${err?.response?.status ?? '-'})`);
        }
      }
      refreshLists();

      // O decoder precisa soltar antes do proximo pipeline (ver BACK_DELAY_MS).
      handlerRef.current?.destroy();
      handlerRef.current = null;
      setTimeout(() => {
        sayMem('Player troca de episodio');
        navigation.replace('Player', {
          id: next.Id!,
          resume: true,
          autoRun: run,
          audioLang: audioLangRef.current ?? undefined,
        });
      }, BACK_DELAY_MS);
    },
    [closeCard, hideSkip, runtimeSeconds, autoRun, stopReport, params.id, userId, refreshLists, navigation],
  );
  const advanceRef = useRef(advance);
  advanceRef.current = advance;

  /** "Parar" do "Ainda esta assistindo?". */
  const stopWatching = useCallback(() => {
    closeCard('Parar');
    leave();
  }, [closeCard, leave]);

  /**
   * Chamada a cada timeupdate, com o tempo de FILME. So le refs (o onTime foi
   * criado junto com o handler e nao ve estado novo) e so mexe em estado quando
   * algo muda na tela.
   */
  const evaluateRef = useRef<(position: number) => void>(() => {});
  evaluateRef.current = position => {
    if (leavingRef.current || advancingRef.current) return;
    // Seek a caminho: a posicao que chega ainda e a de antes dele.
    if (scrubTargetRef.current != null || landingRef.current != null) return;
    const segments = segmentsRef.current;
    const data = itemRef.current;

    // Voltou para antes do inicio de um trecho: ele vale de novo.
    for (const id of Array.from(dismissedRef.current)) {
      const s = segments.find(x => x.id === id);
      if (s && position < s.start) dismissedRef.current.delete(id);
    }

    // Cartao do proximo episodio: so episodio, e so se houver proximo.
    const next = nextRef.current;
    if (data?.Type === 'Episode' && next) {
      const trigger = nextTriggerAt(segments, runtimeSeconds());
      if (trigger != null && position < trigger) {
        cardDoneRef.current = false;
        closeCard(null);
      } else if (trigger != null && !cardDoneRef.current && !menuOpenRef.current && !syncModeRef.current) {
        cardDoneRef.current = true;
        const kind = shouldAskStillWatching(autoRun, interactedRef.current) ? 'still' : 'next';
        hideSkip(null);
        setControlsVisible(false);
        countdownRef.current = NEXT_COUNTDOWN_SECONDS;
        setCountdown(NEXT_COUNTDOWN_SECONDS);
        cardRef.current = { kind };
        setCardState({ kind });
        const origem = segments.some(s => s.kind === 'Outro') ? 'Outro' : '30 s do fim';
        say(
          kind === 'still'
            ? `proximo: ainda esta assistindo? (${autoRun} seguidos)`
            : `proximo: cartao em ${position.toFixed(1)}s (${origem}, gatilho ${trigger.toFixed(1)}s) ` +
                `autoplay=${autoplayRef.current}`,
        );
      }
    }
    if (cardRef.current) return;

    // Botao de pular. Filme tambem pula os creditos; episodio tem o cartao.
    const seg = skippableAt(segments, position, data?.Type === 'Movie' ? MOVIE_SKIPPABLE : SKIPPABLE);
    const shown = skipRef.current;
    if (shown?.mode === 'ask' && shown.segment.id !== seg?.id) hideSkip('saiu do trecho');
    if (!seg || dismissedRef.current.has(seg.id) || menuOpenRef.current || syncModeRef.current) return;
    dismissedRef.current.add(seg.id);
    const key = skipKeyOf(seg.kind);
    const mode = key ? usePlaybackPrefs.getState()[key] : 'ask';
    if (mode === 'none') {
      say(`segmento: ${seg.kind} sem botao (configuracao)`);
      return;
    }
    if (mode === 'auto') {
      if (!keepRef.current.has(seg.id)) skipSegment(seg, 'auto');
      return;
    }
    say(
      `segmento: botao ${seg.kind} em ${position.toFixed(1)}s ` +
        `(${seg.start.toFixed(1)}-${seg.end.toFixed(1)})`,
    );
    showSkip({ segment: seg, mode: 'ask' });
  };

  /** Fim do video. Com o cartao contando e autoplay, o proximo nao espera o resto da contagem. */
  const onEndedRef = useRef<() => void>(() => {});
  onEndedRef.current = () => {
    if (cardRef.current?.kind === 'next' && autoplayRef.current && nextRef.current) {
      void advance('autoplay');
      return;
    }
    leave();
  };

  // Contagem do autoplay: anda so com o cartao na tela e o video rodando.
  useEffect(() => {
    if (card?.kind !== 'next' || !autoplay || paused) return;
    const timer = setInterval(() => {
      countdownRef.current -= 1;
      setCountdown(Math.max(0, countdownRef.current));
      if (countdownRef.current <= 0) {
        clearInterval(timer);
        void advanceRef.current('autoplay');
      }
    }, 1000);
    return () => clearInterval(timer);
  }, [card, autoplay, paused]);

  // --- montagem ---------------------------------------------------------------
  const cancelledRef = useRef(false);

  useEffect(() => {
    controlsVisibleRef.current = controlsVisible;
  }, [controlsVisible]);

  // HUD: entra e sai com opacidade + deslize, no driver nativo. Ao sair, so
  // desmonta depois da animacao - montado, ele nao custa nada parado.
  const hudAnim = useRef(new Animated.Value(1)).current;
  const [hudMounted, setHudMounted] = useState(true);
  useEffect(() => {
    if (controlsVisible) setHudMounted(true);
    else setScrubbingUi(false);
    const anim = Animated.timing(hudAnim, {
      toValue: controlsVisible ? 1 : 0,
      duration: HUD_ANIM_MS,
      useNativeDriver: true,
    });
    anim.start(({ finished }) => {
      if (finished && !controlsVisible && !cancelledRef.current) setHudMounted(false);
    });
    return () => anim.stop();
  }, [controlsVisible, hudAnim]);
  // Um no so (a tela re-renderiza 4x/s com o HUD aberto).
  const hudSlide = useRef(
    hudAnim.interpolate({ inputRange: [0, 1], outputRange: [HUD_SLIDE, 0] }),
  ).current;
  const triedTranscodeRef = useRef(false);

  const startPlayback = useCallback(
    async (
      forceTranscode: boolean,
      subtitleStreamIndex?: number,
      resumeAtSeconds?: number,
      /** "Tentar de novo": a legenda que estava ligada (null = nenhuma), nao a padrao. */
      keepSubtitle?: number | null,
    ) => {
      try {
        let startTicks = 0;
        if (resumeAtSeconds != null) {
          startTicks = msToTicks(resumeAtSeconds * 1000);
        } else if (__DEV__ && params.startAt != null) {
          // So no simulador: comecar perto do trecho que se quer conferir.
          startTicks = msToTicks(params.startAt * 1000);
        } else if (params.resume) {
          // Posicao de AGORA no servidor, nao a do cache: o item em cache pode ser
          // de antes do ultimo play, e ai o "Continuar" comecava do ponto velho.
          const fresh = await fetchItem(params.id, userId).catch(() => itemRef.current);
          startTicks = fresh?.UserData?.PlaybackPositionTicks ?? 0;
        }
        // Proximo episodio depois de uma troca de audio: a faixa no mesmo idioma,
        // achada pelos METADADOS do item - nunca por um PlaybackInfo a mais. Uma vez
        // so; recargas (legenda de imagem, "Tentar de novo") ja tem a faixa na ref.
        let sourceId = planRef.current?.mediaSourceId;
        if (params.audioLang && audioLangRef.current == null) {
          audioLangRef.current = params.audioLang;
          const meta = itemRef.current ?? (await fetchItem(params.id, userId).catch(() => null));
          const source = meta?.MediaSources?.[0];
          audioStreamRef.current = pickAudioIndex(source?.MediaStreams ?? meta?.MediaStreams, params.audioLang);
          sourceId = sourceId ?? source?.Id ?? undefined;
          say(
            `audio: idioma do episodio anterior '${params.audioLang}' -> ` +
              `${audioStreamRef.current != null ? `faixa ${audioStreamRef.current}` : 'a do servidor'}`,
          );
        }
        // Faixa pedida (audio escolhido, legenda de imagem, legenda mantida numa
        // troca de audio) so vale com o MediaSourceId junto. Sem pedido, nada
        // muda na abertura: o servidor escolhe pelas preferencias do usuario.
        const wantsTracks = audioStreamRef.current != null || subtitleStreamIndex !== undefined;
        const plan = await planPlayback({
          itemId: params.id,
          userId,
          startPositionTicks: startTicks,
          audioStreamIndex: audioStreamRef.current ?? undefined,
          mediaSourceId: wantsTracks ? sourceId : undefined,
          forceTranscode,
          subtitleStreamIndex,
        });
        if (cancelledRef.current) return;
        planRef.current = plan;
        setAudioTracks(plan.audioTracks);
        setAudioStream(plan.audioStreamIndex);
        // Quem decide o offset e o VideoHandler, medindo a playlist (onTimeline).
        streamOffsetRef.current = 0;
        positionRef.current = ticksToMs(startTicks) / 1000;
        // Zera o barramento: senao a legenda nova seria avaliada no tempo do
        // filme anterior ate o primeiro timeupdate.
        publishTime(positionRef.current);

        setTracks(plan.subtitles);
        // Legenda padrao: a que o SERVIDOR escolheu pelas preferencias do usuario
        // (SubtitleMode, SubtitleLanguagePreference). So na abertura - numa
        // recarga para queimar legenda de imagem, quem escolheu foi o usuario.
        if (keepSubtitle !== undefined) {
          if (keepSubtitle != null) applySubtitleRef.current?.(keepSubtitle, plan.subtitles);
        } else if (subtitleStreamIndex === undefined && plan.defaultSubtitleIndex != null) {
          applySubtitleRef.current?.(plan.defaultSubtitleIndex, plan.subtitles);
        }

        // Playing JA, antes do primeiro segmento: num item do catalogo a espera
        // pode passar de um minuto, e e por /Sessions que o servidor sabe que ha
        // alguem assistindo. Depois da legenda padrao, para o Playing ja levar o
        // indice dela - antes saia -1 ate o primeiro Progress.
        stoppedRef.current = false;
        void reportStart({
          itemId: params.id,
          plan,
          positionMs: positionRef.current * 1000,
          subtitleStreamIndex: subtitleStreamRef.current,
        }).catch(() => {});

        const handler = new VideoHandler(plan, {
          onReady: () => !cancelledRef.current && setReady(true),
          onBuffering: value => !cancelledRef.current && setBuffering(value),
          onEnded: () => onEndedRef.current(),
          onError: message => {
            stopReport();
            if (!cancelledRef.current) setError(message);
          },
          onSourceUnsupported: () => {
            // Uma tentativa so: se o transcode tambem falhar, e erro de verdade.
            if (cancelledRef.current || triedTranscodeRef.current) {
              setError('O aparelho recusou este arquivo, mesmo transcodificado.');
              return;
            }
            triedTranscodeRef.current = true;
            handlerRef.current?.destroy();
            handlerRef.current = null;
            startedRef.current = false;
            setReady(false);
            setBuffering(true);
            void startPlayback(true);
          },
          onTimeline: offset => {
            streamOffsetRef.current = offset;
          },
          onTime: seconds => {
            // Daqui para fora tudo trabalha em tempo de FILME, nao de stream.
            const absoluto = seconds + streamOffsetRef.current;
            positionRef.current = absoluto;
            publishTime(absoluto);
            // O seek chegou: Progress com a posicao NOVA, logo depois do seek.
            const landing = landingRef.current;
            const landed = landing != null && Math.abs(absoluto - landing) < SEEK_LANDED_SECONDS;
            if (landed) {
              landingRef.current = null;
              lastReportRef.current = 0;
              reportNow();
            }
            // A barra de progresso so existe com os controles na tela. Fora
            // disso, atualizar o estado aqui re-renderizava a arvore 4x/s. Com
            // scrubbing ou seek a caminho, a barra mostra o ALVO, nao o tempo
            // que ainda esta tocando.
            const scrubbing = scrubTargetRef.current != null || landingRef.current != null;
            if (!cancelledRef.current && controlsVisibleRef.current && !scrubbing) {
              setPosition(absoluto);
              setBufferedEnd(bufferedEndAt(handlerRef.current, seconds) + streamOffsetRef.current);
            }
            // Botao de pular e cartao do proximo: alguns segmentos em memoria, sem rede.
            if (!cancelledRef.current) evaluateRef.current(absoluto);
          },
        });
        handlerRef.current = handler;
        await handler.start();
      } catch (err: any) {
        stopReport();
        if (!cancelledRef.current) setError(String(err?.message ?? err));
        say(`player: falha ao preparar: ${err?.message ?? err}`);
      }
    },
    [params.id, params.resume, params.audioLang, userId, leave, stopReport, setTracks, reportNow],
  );

  /**
   * Liga uma faixa SEM mexer no menu nem na pausa: legenda padrao na abertura e
   * recarga. Faixa de imagem nao tem o que buscar - na abertura o servidor ja a
   * queima no transcode.
   */
  const applySubtitleRef = useRef<
    ((index: number, list?: SubtitleTrack[], fresh?: boolean) => void) | null
  >(null);
  applySubtitleRef.current = (index, list = tracksRef.current, fresh = false) => {
    const track = list.find(t => t.streamIndex === index);
    if (!track) return;
    subtitleStreamRef.current = index;
    setSubtitleStream(index);
    if (track.delivery !== 'external' || !track.url) return;
    say(`legendas: ligando faixa ${index} (${track.language || track.label})`);
    setCues([]);
    setSubtitleLoading(true);
    void fetchSubtitleCues(track.url, fresh)
      .then(setCues)
      .catch(err => say(`legendas: falha ao buscar: ${err?.message ?? err}`))
      .finally(() => setSubtitleLoading(false));
  };

  /**
   * "Recarregar legendas": relista as faixas do item e busca de novo a ativa. No
   * catalogo a legenda real pode chegar depois do inicio (e e uma faixa so).
   */
  const reloadSubtitles = useCallback(async () => {
    const plan = planRef.current;
    if (!plan) return;
    setSubtitleLoading(true);
    try {
      const fresh = await refreshSubtitles({
        itemId: params.id,
        mediaSourceId: plan.mediaSourceId,
        userId,
      });
      setTracks(fresh);
      say(`legendas: recarregadas, ${fresh.length} faixa(s)`);
      const current = subtitleStreamRef.current;
      if (current != null) applySubtitleRef.current?.(current, fresh, true);
    } catch (err: any) {
      say(`legendas: falha ao recarregar: ${err?.message ?? err}`);
    } finally {
      setSubtitleLoading(false);
    }
  }, [params.id, userId, setTracks]);

  const chooseSubtitle = useCallback(
    (streamIndex: number | null) => {
      pokeControls();
      subtitleStreamRef.current = streamIndex;
      setSubtitleStream(streamIndex);
      lastReportRef.current = 0;
      reportNow();

      if (streamIndex === null) {
        setCues([]);
        setSubtitleLoading(false);
        closeMenu();
        return;
      }

      const track = tracksRef.current.find(t => t.streamIndex === streamIndex);
      if (!track) {
        closeMenu();
        return;
      }

      if (track.delivery === 'external' && track.url) {
        // Buscamos e desenhamos nos mesmos - nada vai para o addTextTrack.
        setCues([]);

        // O filme ja esta parado desde a abertura do menu. Se a faixa nao esta em
        // cache, seguramos a pausa ate o servidor terminar de extrair; se esta,
        // fechar o menu ja retoma.
        const instantaneo = hasCachedCues(track.url);
        setSubtitleLoading(!instantaneo);
        closeMenu(!instantaneo);

        void fetchSubtitleCues(track.url)
          .then(setCues)
          .catch(err => say(`legendas: falha ao buscar: ${err?.message ?? err}`))
          .finally(() => {
            setSubtitleLoading(false);
            if (!instantaneo) closeMenu();
          });
        return;
      }

      // Legenda de imagem (PGS/VobSub): nao existe como faixa de texto, o servidor
      // precisa queima-la no video. Recarregar ja recomeca tocando, entao soltamos
      // a pausa do menu em vez de deixar o filme parado.
      say(`player: legenda de imagem ${streamIndex}, recarregando`);
      pausadoPeloMenuRef.current = false;
      pausedRef.current = false;
      setPaused(false);
      closeMenu();
      restartWithRef.current?.({ subtitle: streamIndex });
    },
    [closeMenu, pokeControls, reportNow],
  );

  /** Linha "Audio" do menu: troca a lista para as faixas de audio. */
  const openAudioMenu = useCallback(() => {
    pokeControls();
    setMenuKind('audio');
  }, [pokeControls]);

  /**
   * Outra faixa de audio. O transcode do servidor leva UMA faixa de audio, entao
   * trocar e um PlaybackInfo novo, do ponto onde estava, como na legenda de
   * imagem. A escolha vai nos reportes e o servidor a lembra para o item; o
   * idioma segue para o proximo episodio.
   */
  const chooseAudio = useCallback(
    (streamIndex: number | null) => {
      const plan = planRef.current;
      const track = plan?.audioTracks.find(t => t.streamIndex === streamIndex);
      if (!plan || !track || streamIndex === plan.audioStreamIndex) {
        closeMenu();
        return;
      }
      say(`player: audio ${streamIndex} (${track.language || track.label}), recarregando`);
      audioStreamRef.current = streamIndex;
      audioLangRef.current = track.language || null;
      pausadoPeloMenuRef.current = false;
      pausedRef.current = false;
      setPaused(false);
      closeMenu();
      restartWithRef.current?.({});
    },
    [closeMenu],
  );

  /**
   * Novo PlaybackInfo do ponto onde estava: legenda de imagem (o servidor a
   * queima no video) ou outra faixa de audio (a ref ja tem a escolhida).
   */
  const restartWithRef = useRef<((change: { subtitle?: number }) => void) | null>(null);
  const restartWith = useCallback(
    (change: { subtitle?: number }) => {
      const at = positionRef.current;
      // A sessao antiga acaba aqui (outro PlaySessionId vem no novo PlaybackInfo).
      stopReport();
      handlerRef.current?.destroy();
      handlerRef.current = null;
      startedRef.current = false;
      setReady(false);
      setBuffering(true);
      if (change.subtitle !== undefined) {
        void startPlayback(true, change.subtitle, at);
        return;
      }
      // Troca de audio: a legenda que estava ligada continua (-1 = nenhuma; sem
      // isso o servidor aplicaria a padrao e poderia queimar uma de imagem).
      const keep = subtitleStreamRef.current;
      void startPlayback(true, keep ?? -1, at, keep);
    },
    [startPlayback, stopReport],
  );
  restartWithRef.current = restartWith;

  /**
   * "Tentar de novo" da tela de erro. A nova tentativa automatica (uma, so por
   * timeout) ja aconteceu no hls.js; daqui em diante quem decide e o usuario.
   * Um PlaybackInfo novo, no ponto onde parou - um transcode novo, uma vez.
   */
  const retry = useCallback(() => {
    // Nunca chegou a ter plano (o PlaybackInfo falhou): repete a abertura, que
    // busca de novo a posicao de retomada.
    const planned = planRef.current != null;
    const at = landingRef.current ?? positionRef.current;
    const keep = subtitleStreamRef.current;
    say(`player: tentar de novo${planned ? ` em ${at.toFixed(1)}s` : ''}`);
    if (seekTimerRef.current) clearTimeout(seekTimerRef.current);
    scrubTargetRef.current = null;
    landingRef.current = null;
    handlerRef.current?.destroy();
    handlerRef.current = null;
    startedRef.current = false;
    setError(null);
    setReady(false);
    setBuffering(true);
    void (planned ? startPlayback(false, undefined, at, keep) : startPlayback(false));
  }, [startPlayback]);

  useEffect(() => {
    cancelledRef.current = false;
    say(`tela Player: id=${params.id} autoRun=${params.autoRun ?? 0}`);
    // Trechos: uma vez por play, junto com o PlaybackInfo e sem segurar o comeco.
    void fetchSegments(params.id).then(list => {
      if (!cancelledRef.current) segmentsRef.current = list;
    });
    void startPlayback(false);

    return () => {
      cancelledRef.current = true;
      if (hideTimer.current) clearTimeout(hideTimer.current);
      if (seekTimerRef.current) clearTimeout(seekTimerRef.current);
      if (skipTimerRef.current) clearTimeout(skipTimerRef.current);
      handlerRef.current?.destroy();
      handlerRef.current = null;
    };
    // Roda uma vez por item.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params.id]);

  // Proximo episodio e a preferencia de autoplay: uma vez por play, so metadados.
  const seriesId = item.data?.Type === 'Episode' ? item.data.SeriesId ?? null : null;
  useEffect(() => {
    if (!seriesId) return;
    let alive = true;
    fetchNextEpisode({ seriesId, itemId: params.id, userId })
      .then(next => {
        if (!alive) return;
        nextRef.current = next;
        setNextEpisode(next);
        say(
          next
            ? `proximo: ${episodeTag(next.ParentIndexNumber, next.IndexNumber) ?? '?'} ` +
                `${next.Id?.slice(0, 8)} (so metadados)`
            : 'proximo: nenhum (ultimo episodio)',
        );
      })
      .catch((err: any) => say(`proximo: falha ao buscar (HTTP ${err?.response?.status ?? '-'})`));
    fetchAutoplay()
      .then(value => {
        if (!alive) return;
        autoplayRef.current = value;
        setAutoplay(value);
        say(`proximo: autoplay=${value}`);
      })
      .catch(() => say('proximo: autoplay desconhecido, so o botao'));
    return () => {
      alive = false;
    };
  }, [seriesId, params.id, userId]);

  // Reporte de progresso. O playSessionId vai junto - e por ele que o servidor
  // encerra o transcode.
  useEffect(() => {
    if (!ready) return;
    const plan = planRef.current;
    if (!plan) return;

    // O Playing ja saiu em startPlayback, antes do primeiro segmento.
    say(`player: primeiro quadro apos ${waitedRef.current} s de espera`);
    sayMem('Player');
    const timer = setInterval(() => {
      if (stoppedRef.current) return;
      const paused = handlerRef.current?.paused ?? false;
      // Loga a posicao junto: e a prova barata de que a reproducao avanca de
      // verdade, e nao so de que o timer esta correndo.
      say(`player: pos=${positionRef.current.toFixed(1)}s paused=${paused}`);
      void reportProgress({
        itemId: params.id,
        plan,
        positionMs: positionRef.current * 1000,
        paused,
        subtitleStreamIndex: subtitleStreamRef.current,
      }).catch(() => {});
    }, PROGRESS_REPORT_MS);

    return () => clearInterval(timer);
  }, [ready, params.id]);

  // Ir para background destroi o player e sai da tela. E a politica da propria
  // Amazon: retomar uma sessao de decoder num aparelho de 1 GB e onde moram os
  // bugs de tela preta.
  const appState = useKeplerAppStateManager();
  useEffect(() => {
    const subscription = appState.addAppStateListener?.('change', (next: any) => {
      if (String(next) === 'background') leave();
    });
    return () => subscription?.remove?.();
  }, [appState, leave]);

  // --- teclas -----------------------------------------------------------------
  useTVEventHandler((evt: HWEvent) => {
    if (!evt || evt.eventKeyAction !== EVENT_KEY_DOWN) return;
    const handler = handlerRef.current;
    // Qualquer tecla prova que ha alguem vendo: zera a conta do "Ainda esta assistindo?".
    interactedRef.current = true;
    // Trocando de episodio ou saindo pelos creditos: nada mais a fazer.
    if (advancingRef.current) return;

    // Com o menu aberto, so o Voltar interessa aqui: a navegacao e a selecao
    // ficam por conta dos botoes focaveis, que usam o mesmo caminho nativo do
    // resto do app. Tentar interpretar a tecla central aqui foi um erro - o
    // controle fisico gera um eventType diferente do injetado por software, e o
    // menu abria mas nao selecionava.
    if (menuOpenRef.current) {
      if (evt.eventType === 'back') closeMenu();
      return;
    }

    // Barra de sincronia aberta: ← → ajustam a legenda em vez de andar no filme.
    // Qualquer outra tecla so fecha a barra - inclusive Voltar, que aqui NAO sai
    // do player: quem acabou de calibrar nao quer perder o filme por um toque.
    if (syncModeRef.current) {
      switch (evt.eventType) {
        case 'left':
        case 'rewind':
        case 'mediaRewind':
        case 'skip_backward':
          // Legenda atrasada em relacao a fala: trazer para antes.
          changeDelay(-SYNC_STEP_SECONDS);
          armSync();
          return;
        case 'right':
        case 'forward':
        case 'fastForward':
        case 'mediaFastForward':
        case 'skip_forward':
          changeDelay(SYNC_STEP_SECONDS);
          armSync();
          return;
        default:
          closeSync();
          return;
      }
    }

    // Cartao do proximo episodio: OK e setas sao dos botoes dele (foco nativo, como
    // no menu). Voltar fecha o cartao e os creditos seguem.
    if (cardRef.current) {
      switch (evt.eventType) {
        case 'back':
          closeCard('Voltar');
          return;
        case 'play':
        case 'pause':
        case 'playPause':
          togglePause();
          return;
        default:
          return;
      }
    }

    // Botao de pular na tela: o OK e dele (o Pressable atende), e Voltar so o
    // esconde. O resto (setas, legendas) segue normal.
    if (skipRef.current) {
      switch (evt.eventType) {
        case 'kpenter':
        case 'enter':
        case 'select':
          return;
        case 'back':
          hideSkip('Voltar');
          return;
      }
    }

    switch (evt.eventType) {
      // Nomes MEDIDOS no controle fisico deste aparelho, lidos do log de
      // teclas nao tratadas: o botao central manda `kpenter` (nao `enter`,
      // nem `select`) e o de reproducao manda `play`. Os demais ficam como
      // rede de seguranca para outros controles.
      case 'kpenter':
      case 'enter':
      case 'select':
      case 'play':
      case 'pause':
      case 'playPause':
        togglePause();
        return;
      case 'back':
        leave();
        return;
      case 'up':
        // Abre o menu de legendas mesmo sem faixas: ele tem "Recarregar", e no
        // catalogo a legenda pode chegar depois do inicio. O foco inicial vem do
        // hasTVPreferredFocus na faixa ativa.
        openMenu();
        setControlsVisible(true);
        return;
      // Os botoes dedicados do controle mandam `rewind` e `forward` - nomes
      // MEDIDOS no log de teclas nao tratadas, nao adivinhados. Ate agora so o
      // direcional andava no tempo, e quem apertava os botoes de avancar e
      // retroceder nao via nada acontecer.
      // `skip_backward`/`skip_forward`: os botoes de pular deste controle, tambem
      // lidos do log ("tecla nao tratada") - antes nao faziam nada.
      case 'rewind':
      case 'mediaRewind':
      case 'skip_backward':
      case 'left':
        scrub(-SEEK_STEP_SECONDS);
        return;
      case 'forward':
      case 'fastForward':
      case 'mediaFastForward':
      case 'skip_forward':
      case 'right':
        scrub(SEEK_STEP_SECONDS);
        return;
      default:
        // Descobrir nomes de tecla que ainda nao conhecemos (o controle fisico
        // difere do inputd-cli).
        say(`player: tecla nao tratada '${String(evt.eventType)}'`);
        pokeControls();
    }
  });

  useEffect(() => {
    scheduleHide();
  }, [scheduleHide]);

  // --- surface ----------------------------------------------------------------
  const onSurfaceCreated = useCallback((handle: string) => {
    surfaceRef.current = handle;
    const handler = handlerRef.current;
    if (!handler) return;
    handler.attachSurface(handle);
    if (startedRef.current) return;
    startedRef.current = true;

    // O play() so pode sair daqui: antes da surface existir nao ha onde desenhar.
    handler.play().catch((err: any) => {
      say(`player: play falhou: ${err?.message ?? err}`);
      setError(String(err?.message ?? err));
    });
  }, []);

  const onSurfaceDestroyed = useCallback((handle: string) => {
    handlerRef.current?.detachSurface(handle);
    surfaceRef.current = null;
  }, []);

  // Com offset, a duracao que o player conhece e so o PEDACO que restou; a barra
  // de progresso precisa do filme inteiro.
  const runtime = ticksToMs(planRef.current?.runTimeTicks ?? 0) / 1000;
  const duration = runtime || handlerRef.current?.duration || 0;
  const progress = duration > 0 ? Math.min(1, position / duration) : 0;
  const remaining = Math.max(0, duration - position);
  const bufferedProgress =
    duration > 0 ? Math.max(progress, Math.min(1, bufferedEnd / duration)) : 0;

  // Episodio: a serie em destaque e "T1 E4 · titulo" embaixo. Filme: so o nome.
  const data = item.data;
  const isEpisode = data?.Type === 'Episode';
  const title = data ? (isEpisode ? (data.SeriesName ?? data.Name) : data.Name) ?? '' : '';
  const subtitle =
    data && isEpisode ? [episodeCode(data), data.Name].filter(Boolean).join(' · ') : null;

  if (error) {
    return (
      <View style={[styles.screen, styles.errorScreen]}>
        <Text style={styles.errorTitle}>Não foi possível reproduzir</Text>
        <Text style={styles.errorBody}>{error}</Text>
        <Focusable
          label="Tentar de novo"
          icon="replay"
          variant="primary"
          hasTVPreferredFocus
          onPress={retry}
          style={styles.errorAction}
        />
        <Text style={styles.errorHint}>Voltar sai.</Text>
      </View>
    );
  }

  return (
    <View style={[styles.screen, { width, height }]}>
      {ready ? (
        <>
          <KeplerVideoSurfaceView
            style={styles.surface}
            onSurfaceViewCreated={onSurfaceCreated}
            onSurfaceViewDestroyed={onSurfaceDestroyed}
          />
          <SubtitleOverlay cues={cues} delay={subDelay} />
          {subtitleLoading ? (
            <View style={styles.subtitleLoading}>
              <Text style={styles.subtitleLoadingText}>Carregando legenda…</Text>
            </View>
          ) : null}
        </>
      ) : null}

      {buffering ? (
        <View style={styles.buffering}>
          <ActivityIndicator size="large" color={colors.accent} />
          {/* Antes do primeiro quadro a espera pode passar de um minuto (item do
              catalogo). Mostrar que esta andando e como cancelar. */}
          {!ready ? (
            <>
              <Text style={styles.preparing}>
                Preparando o vídeo{waitedSeconds >= 3 ? ` · ${waitedSeconds} s` : '…'}
              </Text>
              <Text style={styles.preparingHint}>Voltar cancela</Text>
            </>
          ) : (
            <Text style={styles.preparing}>
              Carregando…{stallSeconds >= 3 ? ` ${stallSeconds} s` : ''}
            </Text>
          )}
        </View>
      ) : null}

      {controlsVisible && paused && !buffering && !subtitleMenu ? (
        <View style={styles.pauseBadge} pointerEvents="none">
          <Image source={icons.pause} style={styles.pauseIcon} />
        </View>
      ) : null}

      {hudMounted ? (
        <Animated.View
          style={[styles.controls, { opacity: hudAnim, transform: [{ translateY: hudSlide }] }]}
          pointerEvents="none">
          <Fade edge="bottom" color="#000000" stops={HUD_FADE} steps={28} style={styles.controlsFade} />
          <View style={styles.controlsBody}>
            <Text style={styles.title} numberOfLines={1}>
              {title}
            </Text>
            {subtitle ? (
              <Text style={styles.subtitle} numberOfLines={1}>
                {subtitle}
              </Text>
            ) : null}
            <View style={styles.progressRow}>
              <Text style={[styles.time, styles.timeStart]}>{formatTime(position)}</Text>
              <ProgressBar
                progress={progress}
                buffered={bufferedProgress}
                active={scrubbingUi}
                label={formatTime(position)}
              />
              <Text style={[styles.time, styles.timeEnd]}>{formatTime(duration)}</Text>
            </View>
            <View style={styles.hints}>
              <Image source={icons[paused ? 'play' : 'pause']} style={styles.playIcon} />
              <Text style={[styles.hintText, styles.playHint]}>{paused ? 'OK continua' : 'OK pausa'}</Text>
              <Hint icon="rewind" label="← →  10 s" />
              <Hint icon="subtitles" label="↑  Legendas e áudio" />
              <Hint icon="back" label="Voltar sai" />
              <View style={styles.hintsGap} />
              {duration > 0 ? <Text style={styles.endsAt}>{endsAtLabel(remaining)}</Text> : null}
            </View>
          </View>
        </Animated.View>
      ) : null}

      {subtitleMenu && menuKind === 'audio' ? (
        <SubtitleMenu key="audio" kind="audio" tracks={audioTracks} current={audioStream} onSelect={chooseAudio} />
      ) : subtitleMenu ? (
        <SubtitleMenu
          key="subtitles"
          tracks={tracks}
          current={subtitleStream}
          onSelect={chooseSubtitle}
          // Com uma faixa so nao ha o que trocar: a linha nem aparece.
          onAudio={audioTracks.length > 1 ? openAudioMenu : undefined}
          audioLabel={audioShortLabel(audioTracks.find(t => t.streamIndex === audioStream))}
          onReload={() => void reloadSubtitles()}
          reloading={subtitleLoading}
          onSync={openSync}
          delay={subDelay}
        />
      ) : null}

      {syncMode ? (
        <View style={styles.syncBar} pointerEvents="none">
          <Text style={styles.syncValue}>Legenda {formatDelay(subDelay)}</Text>
          <Text style={styles.syncHint}>←  adiantar  ·  atrasar  →  ·  OK confirma</Text>
        </View>
      ) : null}

      {skip && !card && !subtitleMenu ? (
        <SkipOverlay
          note={skip.mode === 'skipped' ? SKIPPED_LABEL[skip.segment.kind] : undefined}
          label={
            skip.mode === 'skipped' ? UNDO_LABEL[skip.segment.kind] : SKIP_LABEL[skip.segment.kind]
          }
          icon={skip.mode === 'skipped' ? 'replay' : 'forward'}
          onPress={pressSkip}
        />
      ) : null}

      {card && nextEpisode ? (
        <NextUpCard
          episode={nextEpisode}
          kind={card.kind}
          countdown={card.kind === 'next' && autoplay ? countdown : null}
          onWatch={() => void advance(card.kind === 'still' ? 'continuar' : 'botao')}
          onDismiss={card.kind === 'still' ? stopWatching : () => closeCard('Ver creditos')}
        />
      ) : null}
    </View>
  );
};

const Hint = ({ icon, label }: { icon: IconName; label: string }) => (
  <View style={styles.hint}>
    <Image source={icons[icon]} style={styles.hintIcon} />
    <Text style={styles.hintText}>{label}</Text>
  </View>
);

/**
 * Barra de progresso: trilho, buffer e assistido. No scrubbing ela engrossa e
 * mostra a bolinha vermelha e, acima dela, o balao com o tempo-alvo. A largura
 * vem do onLayout para o balao nao sair pelas pontas.
 */
const ProgressBar = ({
  progress,
  buffered,
  active,
  label,
}: {
  progress: number;
  buffered: number;
  active: boolean;
  label: string;
}) => {
  const [width, setWidth] = useState(0);
  const h = active ? BAR_HEIGHT_ACTIVE : BAR_HEIGHT;
  const x = width * progress;
  const bubbleLeft = Math.max(0, Math.min(width - BUBBLE_WIDTH, x - BUBBLE_WIDTH / 2));
  return (
    <View style={styles.bar} onLayout={e => setWidth(e.nativeEvent.layout.width)}>
      <View style={[styles.barTrack, { height: h, borderRadius: h / 2 }]}>
        <View style={[styles.barBuffered, { width: `${buffered * 100}%` }]} />
        <View style={[styles.barPlayed, { width: `${progress * 100}%` }]} />
      </View>
      {active && width > 0 ? (
        <>
          <View style={[styles.knob, { left: x - KNOB_SIZE / 2 }]} />
          <View style={[styles.bubble, { left: bubbleLeft }]}>
            <Text style={styles.bubbleText}>{label}</Text>
          </View>
        </>
      ) : null}
    </View>
  );
};

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#000000' },
  // A surface fica no fundo; legendas e controles por cima.
  surface: { ...StyleSheet.absoluteFillObject, zIndex: 0 },
  buffering: {
    ...StyleSheet.absoluteFillObject,
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 5,
  },
  pauseBadge: {
    position: 'absolute',
    alignSelf: 'center',
    top: '40%',
    width: 64,
    height: 64,
    borderRadius: 32,
    backgroundColor: 'rgba(0,0,0,0.55)',
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 5,
  },
  pauseIcon: { width: 34, height: 34, tintColor: '#ffffff' },
  preparing: { color: colors.text, fontSize: font.body, marginTop: spacing.md },
  preparingHint: { color: colors.textDim, fontSize: font.small, marginTop: spacing.xs },
  // Alto: o degrade comeca bem acima do titulo e some sem marcar onde termina.
  controls: { position: 'absolute', left: 0, right: 0, bottom: 0, height: 260, zIndex: 5 },
  // Degrade preto de baixo (HUD_FADE): os controles ficam legiveis sem tampar o
  // filme com um retangulo.
  controlsFade: { left: 0, right: 0, top: 0, bottom: 0 },
  controlsBody: {
    position: 'absolute',
    left: '4.5%',
    right: '4.5%',
    bottom: 30,
  },
  title: {
    color: '#ffffff',
    fontSize: 28,
    lineHeight: 32,
    fontWeight: '700',
    letterSpacing: -0.3,
    textShadowColor: 'rgba(0,0,0,0.6)',
    textShadowOffset: { width: 0, height: 2 },
    textShadowRadius: 12,
  },
  subtitle: { color: 'rgba(255,255,255,0.72)', fontSize: font.body, marginTop: 4 },
  progressRow: { flexDirection: 'row', alignItems: 'center', marginTop: spacing.md },
  time: {
    color: 'rgba(255,255,255,0.88)',
    fontSize: 13,
    fontVariant: ['tabular-nums'],
  },
  timeStart: { marginRight: spacing.md },
  timeEnd: { marginLeft: spacing.md },
  // Area da barra mais alta que o trilho: a bolinha e a barra grossa cabem sem
  // empurrar a linha.
  bar: { flex: 1, height: 20, justifyContent: 'center' },
  barTrack: { overflow: 'hidden', backgroundColor: 'rgba(255,255,255,0.22)' },
  barBuffered: {
    position: 'absolute',
    left: 0,
    top: 0,
    bottom: 0,
    backgroundColor: 'rgba(255,255,255,0.42)',
  },
  barPlayed: { position: 'absolute', left: 0, top: 0, bottom: 0, backgroundColor: BAR_PLAYED },
  knob: {
    position: 'absolute',
    top: (20 - KNOB_SIZE) / 2,
    width: KNOB_SIZE,
    height: KNOB_SIZE,
    borderRadius: KNOB_SIZE / 2,
    borderWidth: 2,
    borderColor: '#ffffff',
    backgroundColor: BAR_PLAYED,
  },
  bubble: {
    position: 'absolute',
    bottom: 22,
    width: BUBBLE_WIDTH,
    paddingVertical: spacing.xs,
    borderRadius: 6,
    backgroundColor: 'rgba(20,20,20,0.92)',
    alignItems: 'center',
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.55,
    shadowRadius: 20,
  },
  bubbleText: {
    color: '#ffffff',
    fontSize: 13,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  // Icones e dicas em branco 85%, sem fundo; play/pausa maior.
  hints: { flexDirection: 'row', alignItems: 'center', marginTop: spacing.sm },
  playIcon: { width: 28, height: 28, tintColor: 'rgba(255,255,255,0.85)' },
  playHint: { marginLeft: spacing.xs, marginRight: spacing.lg },
  hint: { flexDirection: 'row', alignItems: 'center', marginRight: spacing.lg },
  hintIcon: { width: 16, height: 16, marginRight: spacing.xs, tintColor: 'rgba(255,255,255,0.85)' },
  hintText: { color: 'rgba(255,255,255,0.85)', fontSize: font.tiny + 2 },
  hintsGap: { flex: 1 },
  endsAt: { color: 'rgba(255,255,255,0.6)', fontSize: font.small },
  subtitleLoading: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 90,
    alignItems: 'center',
    zIndex: 3,
  },
  subtitleLoadingText: {
    color: colors.text,
    fontSize: font.small,
    backgroundColor: 'rgba(0,0,0,0.6)',
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.xs,
    borderRadius: 4,
    overflow: 'hidden',
  },
  // No topo: embaixo fica a propria legenda, que e o que se esta olhando.
  syncBar: {
    position: 'absolute',
    top: spacing.xl,
    alignSelf: 'center',
    alignItems: 'center',
    backgroundColor: 'rgba(20,20,20,0.9)',
    borderRadius: 10,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.08)',
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm,
    zIndex: 6,
  },
  syncValue: { color: colors.text, fontSize: font.heading, fontWeight: '600' },
  syncHint: { color: colors.textDim, fontSize: font.tiny + 1, marginTop: 2 },
  errorScreen: { alignItems: 'center', justifyContent: 'center', paddingHorizontal: spacing.xl },
  errorTitle: { color: colors.text, fontSize: font.title, fontWeight: 'bold' },
  errorBody: {
    color: colors.textDim,
    fontSize: font.body,
    marginTop: spacing.sm,
    textAlign: 'center',
    maxWidth: 600,
  },
  errorAction: { marginTop: spacing.lg },
  errorHint: { color: colors.textFaint, fontSize: font.small, marginTop: spacing.md },
});
