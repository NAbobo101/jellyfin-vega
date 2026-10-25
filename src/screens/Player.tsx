import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Image, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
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
import { useQuery } from '@tanstack/react-query';

import { episodeCode, fetchItem } from '../api/library';
import {
  planPlayback,
  reportProgress,
  reportStart,
  reportStopped,
  msToTicks,
  ticksToMs,
  fetchSubtitleCues,
  hasCachedCues,
} from '../api/playback';
import type { PlaybackPlan } from '../api/playback';
import { say } from '../debug/log';
import type { Nav, ScreenRoute } from '../navigation';
import { Focusable } from '../components/Focusable';
import { SubtitleMenu } from '../components/SubtitleMenu';
import { VideoHandler } from '../player/VideoHandler';
import { SubtitleOverlay } from '../player/SubtitleOverlay';
import { publishTime } from '../player/timeBus';
import type { Cue } from '../player/subtitles';
import { icons, type IconName } from '../assets';
import { Fade } from '../components/Fade';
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
const EVENT_KEY_DOWN = 0;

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
  const { width, height } = useWindowDimensions();

  const [ready, setReady] = useState(false);
  const [buffering, setBuffering] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [paused, setPaused] = useState(false);
  const [position, setPosition] = useState(0);
  const [controlsVisible, setControlsVisible] = useState(true);
  const [subtitleMenu, setSubtitleMenu] = useState(false);
  const [subtitleStream, setSubtitleStream] = useState<number | null>(null);
  const [cues, setCues] = useState<Cue[]>([]);
  const [subtitleLoading, setSubtitleLoading] = useState(false);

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
   * Quando mandamos `StartTimeTicks`, o Jellyfin gera um transcode que COMECA
   * naquele ponto: o `currentTime` que o player devolve volta a zero e passa a
   * ser relativo ao stream, nao ao filme. Sem somar este offset, o reporte de
   * progresso grava a posicao errada no servidor e a legenda - cujas cues tem
   * tempo absoluto - fica fora de sincronia pelo tamanho exato do salto.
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

  const openMenu = useCallback(() => {
    menuOpenRef.current = true;
    setSubtitleMenu(true);
    if (!pausedRef.current) {
      pausadoPeloMenuRef.current = true;
      pausedRef.current = true;
      setPaused(true);
      handlerRef.current?.pause();
    }
  }, []);

  /** `manterPausado` para quando a legenda escolhida ainda esta carregando. */
  const closeMenu = useCallback((manterPausado = false) => {
    menuOpenRef.current = false;
    setSubtitleMenu(false);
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
  const togglePause = useCallback(() => {
    const handler = handlerRef.current;
    if (!handler) return;
    pokeControls();
    const proximo = !pausedRef.current;
    pausedRef.current = proximo;
    setPaused(proximo);
    if (proximo) handler.pause();
    else void handler.play();
  }, [pokeControls]);

  // --- saida ------------------------------------------------------------------
  const leave = useCallback(() => {
    if (leavingRef.current) return true;
    leavingRef.current = true;

    const handler = handlerRef.current;
    const plan = planRef.current;
    const positionMs = positionRef.current * 1000;

    if (handler && plan) {
      void reportStopped({ itemId: params.id, plan, positionMs }).catch(() => {});
    }
    handler?.destroy();
    handlerRef.current = null;

    // O decoder precisa de um instante para soltar; sair na hora deixa a proxima
    // reproducao com tela preta e so audio.
    setTimeout(() => navigation.goBack(), BACK_DELAY_MS);
    return true;
  }, [navigation, params.id]);

  // --- montagem ---------------------------------------------------------------
  const cancelledRef = useRef(false);

  useEffect(() => {
    controlsVisibleRef.current = controlsVisible;
  }, [controlsVisible]);
  const triedTranscodeRef = useRef(false);

  const startPlayback = useCallback(
    async (forceTranscode: boolean, subtitleStreamIndex?: number, resumeAtSeconds?: number) => {
      try {
        const startTicks =
          resumeAtSeconds != null
            ? msToTicks(resumeAtSeconds * 1000)
            : params.resume
              ? (itemRef.current?.UserData?.PlaybackPositionTicks ?? 0)
              : 0;
        const plan = await planPlayback({
          itemId: params.id,
          userId,
          startPositionTicks: startTicks,
          forceTranscode,
          subtitleStreamIndex,
        });
        if (cancelledRef.current) return;
        planRef.current = plan;
        streamOffsetRef.current = ticksToMs(plan.startPositionTicks) / 1000;

        const handler = new VideoHandler(plan, {
          onReady: () => !cancelledRef.current && setReady(true),
          onBuffering: value => !cancelledRef.current && setBuffering(value),
          onEnded: () => leave(),
          onError: message => !cancelledRef.current && setError(message),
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
          onTime: seconds => {
            // Daqui para fora tudo trabalha em tempo de FILME, nao de stream.
            const absoluto = seconds + streamOffsetRef.current;
            positionRef.current = absoluto;
            publishTime(absoluto);
            // A barra de progresso so existe com os controles na tela. Fora
            // disso, atualizar o estado aqui re-renderizava a arvore 4x/s.
            if (!cancelledRef.current && controlsVisibleRef.current) setPosition(absoluto);
          },
        });
        handlerRef.current = handler;
        await handler.start();
      } catch (err: any) {
        if (!cancelledRef.current) setError(String(err?.message ?? err));
        say(`player: falha ao preparar: ${err?.message ?? err}`);
      }
    },
    [params.id, params.resume, userId, leave],
  );

  const chooseSubtitle = useCallback(
    (streamIndex: number | null) => {
      const handler = handlerRef.current;
      pokeControls();
      subtitleStreamRef.current = streamIndex;
      setSubtitleStream(streamIndex);

      if (streamIndex === null) {
        setCues([]);
        setSubtitleLoading(false);
        closeMenu();
        return;
      }

      const track = handler?.listTextTracks().find(t => t.streamIndex === streamIndex);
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
      restartWithSubtitleRef.current?.(streamIndex);
    },
    [closeMenu, pokeControls],
  );

  // Legenda de imagem exige um novo PlaybackInfo: o servidor queima a faixa no
  // video. Recomeca do ponto onde estava.
  const restartWithSubtitleRef = useRef<((streamIndex: number) => void) | null>(null);
  const restartWithSubtitle = useCallback(
    (streamIndex: number) => {
      const at = positionRef.current;
      handlerRef.current?.destroy();
      handlerRef.current = null;
      startedRef.current = false;
      setReady(false);
      setBuffering(true);
      void startPlayback(true, streamIndex, at);
    },
    [startPlayback],
  );
  restartWithSubtitleRef.current = restartWithSubtitle;

  useEffect(() => {
    cancelledRef.current = false;
    void startPlayback(false);

    return () => {
      cancelledRef.current = true;
      if (hideTimer.current) clearTimeout(hideTimer.current);
      handlerRef.current?.destroy();
      handlerRef.current = null;
    };
    // Roda uma vez por item.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params.id]);

  // Reporte de progresso. O playSessionId vai junto - e por ele que o servidor
  // encerra o transcode.
  useEffect(() => {
    if (!ready) return;
    const plan = planRef.current;
    if (!plan) return;

    void reportStart({ itemId: params.id, plan, positionMs: positionRef.current * 1000 }).catch(
      () => {},
    );
    const timer = setInterval(() => {
      const paused = handlerRef.current?.paused ?? false;
      // Loga a posicao junto: e a prova barata de que a reproducao avanca de
      // verdade, e nao so de que o timer esta correndo.
      say(`player: pos=${positionRef.current.toFixed(1)}s paused=${paused}`);
      void reportProgress({
        itemId: params.id,
        plan,
        positionMs: positionRef.current * 1000,
        paused,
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

    // Com o menu aberto, so o Voltar interessa aqui: a navegacao e a selecao
    // ficam por conta dos botoes focaveis, que usam o mesmo caminho nativo do
    // resto do app. Tentar interpretar a tecla central aqui foi um erro - o
    // controle fisico gera um eventType diferente do injetado por software, e o
    // menu abria mas nao selecionava.
    if (menuOpenRef.current) {
      if (evt.eventType === 'back') closeMenu();
      return;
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
        // Abre o menu de legendas apenas se houver faixas. O foco inicial vem do
        // hasTVPreferredFocus na faixa ativa.
        if ((handler?.listTextTracks().length ?? 0) > 0) {
          openMenu();
          setControlsVisible(true);
        } else {
          say('player: nenhuma legenda disponivel neste item');
        }
        return;
      // Os botoes dedicados do controle mandam `rewind` e `forward` - nomes
      // MEDIDOS no log de teclas nao tratadas, nao adivinhados. Ate agora so o
      // direcional andava no tempo, e quem apertava os botoes de avancar e
      // retroceder nao via nada acontecer.
      case 'rewind':
      case 'mediaRewind':
        pokeControls();
        handler?.seekBy(-SEEK_STEP_SECONDS);
        return;
      case 'forward':
      case 'fastForward':
      case 'mediaFastForward':
        pokeControls();
        handler?.seekBy(SEEK_STEP_SECONDS);
        return;
      case 'left':
        pokeControls();
        handler?.seekBy(-SEEK_STEP_SECONDS);
        return;
      case 'right':
        pokeControls();
        handler?.seekBy(SEEK_STEP_SECONDS);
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
        <Text style={styles.errorHint}>Pressione Voltar.</Text>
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
          <SubtitleOverlay cues={cues} />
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
        </View>
      ) : null}

      {controlsVisible && paused && !buffering && !subtitleMenu ? (
        <View style={styles.pauseBadge} pointerEvents="none">
          <Image source={icons.pause} style={styles.pauseIcon} />
        </View>
      ) : null}

      {controlsVisible ? (
        <View style={styles.controls} pointerEvents="none">
          <Fade edge="bottom" color="#000000" strength={0.92} steps={24} style={styles.controlsFade} />
          <View style={styles.controlsBody}>
            <Text style={styles.title} numberOfLines={1}>
              {title}
            </Text>
            {subtitle ? (
              <Text style={styles.subtitle} numberOfLines={1}>
                {subtitle}
              </Text>
            ) : null}
            <View style={styles.track}>
              <View style={[styles.trackFill, { width: `${progress * 100}%` }]} />
              <View style={[styles.knob, { left: `${progress * 100}%` }]} />
            </View>
            <View style={styles.timeRow}>
              <Text style={styles.time}>{formatTime(position)}</Text>
              <Text style={styles.time}>-{formatTime(remaining)}</Text>
            </View>
            <View style={styles.hints}>
              <Hint icon={paused ? 'play' : 'pause'} label={paused ? 'OK continua' : 'OK pausa'} />
              <Hint icon="rewind" label="← →  10 s" />
              <Hint icon="subtitles" label="↑  Legendas" />
              <Hint icon="back" label="Voltar sai" />
            </View>
          </View>
        </View>
      ) : null}

      {subtitleMenu ? (
        <SubtitleMenu
          tracks={handlerRef.current?.listTextTracks() ?? []}
          current={subtitleStream}
          onSelect={chooseSubtitle}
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
  controls: { position: 'absolute', left: 0, right: 0, bottom: 0, height: 200, zIndex: 5 },
  // Degrade do transparente ao preto: os controles ficam legiveis sem tampar o
  // filme com um retangulo.
  controlsFade: { left: 0, right: 0, top: 0, bottom: 0 },
  controlsBody: {
    position: 'absolute',
    left: spacing.xl,
    right: spacing.xl,
    bottom: spacing.lg,
  },
  title: { color: colors.text, fontSize: font.title, fontWeight: 'bold' },
  subtitle: { color: colors.textDim, fontSize: font.body, marginTop: 2 },
  track: {
    height: 4,
    marginTop: spacing.md,
    borderRadius: 2,
    backgroundColor: 'rgba(255,255,255,0.25)',
    justifyContent: 'center',
  },
  trackFill: { height: 4, borderRadius: 2, backgroundColor: colors.accent },
  knob: {
    position: 'absolute',
    width: 12,
    height: 12,
    marginLeft: -6,
    borderRadius: 6,
    backgroundColor: '#ffffff',
  },
  timeRow: { flexDirection: 'row', justifyContent: 'space-between', marginTop: spacing.sm },
  time: { color: colors.text, fontSize: font.small, opacity: 0.85 },
  hints: { flexDirection: 'row', marginTop: spacing.sm },
  hint: { flexDirection: 'row', alignItems: 'center', marginRight: spacing.lg },
  hintIcon: { width: 14, height: 14, marginRight: spacing.xs, tintColor: colors.textDim },
  hintText: { color: colors.textDim, fontSize: font.tiny + 1 },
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
  errorScreen: { alignItems: 'center', justifyContent: 'center', paddingHorizontal: spacing.xl },
  errorTitle: { color: colors.text, fontSize: font.title, fontWeight: 'bold' },
  errorBody: {
    color: colors.textDim,
    fontSize: font.body,
    marginTop: spacing.sm,
    textAlign: 'center',
    maxWidth: 600,
  },
  errorHint: { color: colors.textFaint, fontSize: font.small, marginTop: spacing.lg },
});
