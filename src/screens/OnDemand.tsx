import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Image, ScrollView, StyleSheet, Text, View } from 'react-native';
import { TVFocusGuideView } from '@amazon-devices/react-native-kepler';
import { useNavigation, useRoute } from '@amazon-devices/react-navigation__native';

import { formatRuntime } from '../api/library';
import {
  OnDemandError,
  fetchOnDemandDetails,
  fetchOnDemandRequest,
  requestOnDemand,
  tmdbSized,
  type OnDemandDetails,
  type OnDemandKind,
  type OnDemandRequest,
} from '../api/onDemand';
import { Backdrop } from '../components/Backdrop';
import { Focusable } from '../components/Focusable';
import { say, sayMem } from '../debug/log';
import { FocusScope, useFocusMemory } from '../hooks/useFocusMemory';
import type { Nav, ScreenRoute } from '../navigation';
import { colors, font, radius, spacing } from '../theme';

/** Intervalo entre consultas do pedido e prazo para desistir, por tipo. */
const POLL_MS: Record<OnDemandKind, number> = { filme: 3000, serie: 4000 };
const DEADLINE_MS: Record<OnDemandKind, number> = { filme: 6 * 60_000, serie: 15 * 60_000 };

type Phase =
  | { kind: 'idle' }
  | { kind: 'sending' }
  | { kind: 'preparing'; since: number; detalhe: string | null }
  | { kind: 'ready'; itemId: string }
  | { kind: 'error'; message: string };

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** `estado_serie` vem do TMDb, em ingles. O que nao estiver aqui aparece como veio. */
const SERIES_STATE: Record<string, string> = {
  Ended: 'Encerrada',
  'Returning Series': 'Em exibição',
  Canceled: 'Cancelada',
  'In Production': 'Em produção',
};

/**
 * Detalhes de um titulo FORA da biblioteca, e o pedido dele.
 *
 * Um botao so: "Adicionar e assistir" (filme) ou "Adicionar serie". O pedido
 * grava o titulo no catalogo do servidor; a tela consulta pedido/<imdb> ate sair
 * de "preparando". Filme pronto toca o item_id pelo fluxo normal (o Player ja
 * espera ate 60 s pelo primeiro PlaybackInfo de um item do catalogo, sem nova
 * tentativa automatica). Serie pronta abre a pagina da serie, sem tocar.
 *
 * Nenhum estado de pedido sobrevive a esta tela: ao fechar, a consulta para, e a
 * verdade continua em pedido/<imdb> e no campo `pedido` dos cartoes.
 */
export const OnDemand = () => {
  const navigation = useNavigation<Nav>();
  const { params } = useRoute<ScreenRoute<'OnDemand'>>();
  const imdb = params.imdb;
  const kind: OnDemandKind = params.tipo === 'serie' ? 'serie' : 'filme';
  // Teste no simulador: para em "pronto" sem PlaybackInfo (nada baixa). Em Release, ignorado.
  const hold = __DEV__ && params.hold === true;
  const focusScope = useFocusMemory('sobdemanda');

  const [details, setDetails] = useState<OnDemandDetails | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [phase, setPhase] = useState<Phase>({ kind: 'idle' });
  // Estado inicial do pedido (do cartao ou dos detalhes da serie), so para o rotulo.
  const [initial, setInitial] = useState(params.pedido ?? null);

  const alive = useRef(true);
  const pollTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    say(`tela OnDemand: imdb=${imdb} tipo=${kind}${hold ? ' (hold)' : ''}`);
    sayMem('OnDemand');
    return () => {
      alive.current = false;
      if (pollTimer.current) {
        clearTimeout(pollTimer.current);
        say('sobdemanda: tela fechada, consulta parou');
      }
    };
  }, [imdb, kind, hold]);

  const wait = (ms: number) =>
    new Promise<void>(resolve => {
      pollTimer.current = setTimeout(() => {
        pollTimer.current = null;
        resolve();
      }, ms);
    });

  const onReady = useCallback(
    (req: OnDemandRequest, startedAt: number) => {
      const itemId = req.item_id;
      if (!itemId) {
        setPhase({ kind: 'error', message: 'O servidor disse "pronto", mas sem o item.' });
        return;
      }
      say(`sobdemanda: pedido ${imdb} pronto item=${itemId} em ${Math.round((Date.now() - startedAt) / 1000)} s${hold ? ' (hold, sem play)' : ''}`);
      if (hold) {
        setPhase({ kind: 'ready', itemId });
        return;
      }
      if (kind === 'serie') navigation.replace('Details', { id: itemId });
      else navigation.replace('Player', { id: itemId, resume: true });
    },
    [imdb, kind, hold, navigation],
  );

  /** Segue o pedido ate sair de "preparando", o prazo acabar ou a tela fechar. */
  const follow = useCallback(
    async (first: OnDemandRequest | null, startedAt: number) => {
      let req = first;
      let polls = 0;
      while (alive.current) {
        if (req?.estado === 'pronto') {
          onReady(req, startedAt);
          return;
        }
        if (req?.estado === 'erro') {
          say(`sobdemanda: pedido ${imdb} erro: ${req.detalhe ?? '-'}`);
          setPhase({ kind: 'error', message: req.detalhe || 'O pedido falhou.' });
          return;
        }
        if (req) setPhase({ kind: 'preparing', since: startedAt, detalhe: req.detalhe ?? null });
        if (Date.now() - startedAt > DEADLINE_MS[kind]) {
          say(`sobdemanda: pedido ${imdb} desistiu apos ${polls} consultas`);
          setPhase({
            kind: 'error',
            message: `Ainda não ficou pronto depois de ${DEADLINE_MS[kind] / 60_000} min. Tente de novo mais tarde.`,
          });
          return;
        }
        await wait(POLL_MS[kind]);
        if (!alive.current) return;
        try {
          req = await fetchOnDemandRequest(imdb);
          polls++;
          if (polls % 5 === 1) say(`sobdemanda: consulta ${polls} de ${imdb}: ${req?.estado} ${req?.detalhe ?? ''}`);
        } catch (err) {
          // Falha de rede: tenta na proxima volta. Resposta HTTP de erro: e definitiva.
          if (err instanceof OnDemandError && err.status != null) {
            if (alive.current) setPhase({ kind: 'error', message: err.message });
            return;
          }
          req = null;
        }
      }
    },
    [imdb, kind, onReady],
  );

  useEffect(() => {
    fetchOnDemandDetails(imdb, kind)
      .then(d => {
        if (!alive.current) return;
        setDetails(d);
        say(
          `OnDemand carregado: ${d.nome} tipo=${kind}` +
            (kind === 'serie' ? ` temporadas=${d.temporadas ?? '-'} episodios=${d.episodios ?? '-'}` : '') +
            ` pedido=${d.pedido ?? params.pedido ?? '-'}`,
        );
        const start = kind === 'serie' ? (d.pedido ?? params.pedido ?? null) : (params.pedido ?? null);
        setInitial(start);
        // Ja estava preparando (pedido feito antes): so acompanha, sem pedir de novo.
        if (start === 'preparando') void follow(null, Date.now());
      })
      .catch(err => {
        if (alive.current) setLoadError(String(err?.message ?? err));
      });
    // So na abertura da tela.
  }, []);

  // Segundos de espera, no proprio botao.
  const [elapsed, setElapsed] = useState(0);
  useEffect(() => {
    if (phase.kind !== 'preparing') return;
    const tick = () => setElapsed(Math.round((Date.now() - phase.since) / 1000));
    tick();
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [phase]);

  const onPress = useCallback(() => {
    if (phase.kind === 'sending' || phase.kind === 'preparing' || phase.kind === 'ready') return;
    setPhase({ kind: 'sending' });
    const startedAt = Date.now();
    requestOnDemand(imdb, kind)
      .then(req => {
        if (alive.current) void follow(req, startedAt);
      })
      .catch(err => {
        if (alive.current) setPhase({ kind: 'error', message: String(err?.message ?? err) });
      });
  }, [phase.kind, imdb, kind, follow]);

  if (loadError) {
    return (
      <View style={styles.screen}>
        <Text style={styles.error}>{loadError}</Text>
      </View>
    );
  }
  if (!details) {
    return (
      <View style={styles.screen}>
        <Text style={styles.dim}>Carregando…</Text>
      </View>
    );
  }

  const d = details;
  const poster = tmdbSized(d.poster, 'w342');
  const runtime = d.duracao_min ? formatRuntime(d.duracao_min * 60 * 10_000_000) : null;
  const chips = [
    d.ano ? String(d.ano) : null,
    kind === 'filme' ? runtime : null,
    d.nota ? `★ ${Number(d.nota).toFixed(1)}` : null,
    ...(d.qualidades ?? []),
  ].filter((x): x is string => Boolean(x));
  const seriesLine =
    kind === 'serie' && (d.temporadas || d.episodios)
      ? [
          d.temporadas ? plural(d.temporadas, 'temporada', 'temporadas') : null,
          d.episodios ? plural(d.episodios, 'episódio', 'episódios') : null,
        ]
          .filter(Boolean)
          .join(' · ')
      : null;
  const overview = d.sinopse || null;
  const overviewInEnglish = d.sinopse_em_ingles === true;
  const seriesState = d.estado_serie ? (SERIES_STATE[d.estado_serie] ?? d.estado_serie) : null;
  const cast = (d.elenco ?? [])
    .slice(0, 5)
    .map(p => (p.personagem ? `${p.nome} (${p.personagem})` : p.nome))
    .filter(Boolean);

  const label =
    phase.kind === 'sending'
      ? 'Pedindo…'
      : phase.kind === 'preparing'
        ? `Preparando… ${elapsed} s`
        : phase.kind === 'ready'
          ? 'Pronto · teste, não toca'
          : initial === 'pronto' && phase.kind === 'idle'
            ? kind === 'serie'
              ? 'Abrir série'
              : 'Assistir'
            : kind === 'serie'
              ? '＋ Adicionar série'
              : 'Adicionar e assistir';
  const icon = kind === 'serie' ? (initial === 'pronto' && phase.kind === 'idle' ? 'tv' : undefined) : 'play';

  const note =
    phase.kind === 'error'
      ? phase.message
      : phase.kind === 'preparing'
        ? phase.detalhe ??
          (kind === 'filme'
            ? 'Pondo o filme no catálogo. Costuma levar de 5 a 45 s.'
            : 'Pondo a série no catálogo. Costuma levar alguns minutos.')
        : phase.kind === 'ready'
          ? `item_id ${phase.itemId}`
          : initial === 'erro'
            ? 'O último pedido deste título falhou. Você pode pedir de novo.'
            : null;

  return (
    <FocusScope.Provider value={focusScope}>
      <View style={styles.screen}>
        <Backdrop uri={tmdbSized(d.fundo, 'w1280')} style={styles.backdrop} />
        <View style={styles.scrim} pointerEvents="none" />

        <ScrollView style={styles.fill} contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
          <View style={styles.top}>
            <View style={styles.posterFrame}>
              {poster ? <Image source={{ uri: poster }} style={styles.poster} resizeMode="cover" /> : null}
            </View>

            <View style={styles.info}>
              <Text style={styles.kicker} numberOfLines={1}>
                Fora da biblioteca · sob demanda{kind === 'serie' ? ' · Série' : ''}
              </Text>
              <Text style={styles.title} numberOfLines={2}>
                {d.nome}
              </Text>
              {d.nome_original && d.nome_original !== d.nome ? (
                <Text style={styles.original} numberOfLines={1}>
                  {d.nome_original}
                </Text>
              ) : null}

              {chips.length ? (
                <View style={styles.chips}>
                  {chips.map(c => (
                    <View key={c} style={styles.chip}>
                      <Text style={styles.chipText}>{c}</Text>
                    </View>
                  ))}
                </View>
              ) : null}
              {seriesLine || seriesState ? (
                <Text style={styles.genres}>
                  {[seriesLine, seriesState].filter(Boolean).join('  ·  ')}
                </Text>
              ) : null}
              {d.generos?.length ? (
                <Text style={styles.genres}>{d.generos.slice(0, 3).join('  ·  ')}</Text>
              ) : null}

              <TVFocusGuideView autoFocus trapFocusRight style={styles.actions}>
                <Focusable
                  label={label}
                  icon={icon}
                  variant="primary"
                  hasTVPreferredFocus
                  onPress={onPress}
                  testID="ondemand_action"
                />
              </TVFocusGuideView>
              {note ? (
                <Text style={[styles.note, phase.kind === 'error' && styles.noteError]} numberOfLines={3}>
                  {note}
                </Text>
              ) : null}

              {overview ? (
                <Text style={styles.overview} numberOfLines={5}>
                  {overview}
                  {overviewInEnglish ? <Text style={styles.peopleLabel}>  (sinopse em inglês)</Text> : null}
                </Text>
              ) : null}
              {cast.length ? (
                <Text style={styles.people} numberOfLines={2}>
                  <Text style={styles.peopleLabel}>Elenco </Text>
                  {cast.join(', ')}
                </Text>
              ) : null}
            </View>
          </View>
        </ScrollView>
      </View>
    </FocusScope.Provider>
  );
};

const POSTER_W = 150;
const POSTER_H = 225;

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  fill: { flex: 1 },
  backdrop: { top: 0, right: 0, width: '72%', height: '90%' },
  scrim: { ...StyleSheet.absoluteFillObject, backgroundColor: 'rgba(16,16,16,0.35)' },
  content: { paddingHorizontal: spacing.xl, paddingTop: spacing.xl + spacing.sm, paddingBottom: spacing.xl },
  top: { flexDirection: 'row', alignItems: 'flex-start' },
  posterFrame: {
    width: POSTER_W,
    height: POSTER_H,
    borderRadius: radius.card,
    overflow: 'hidden',
    backgroundColor: colors.surface,
    marginRight: spacing.xl,
  },
  poster: { width: '100%', height: '100%' },
  info: { flex: 1, maxWidth: 480 },
  kicker: { color: colors.accent, fontSize: font.small, fontWeight: '600', marginBottom: 2 },
  title: { color: colors.text, fontSize: font.display, fontWeight: 'bold', lineHeight: 36 },
  original: { color: colors.textDim, fontSize: font.small, marginTop: 2 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', marginTop: spacing.sm },
  chip: {
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.35)',
    borderRadius: 4,
    paddingHorizontal: 7,
    paddingVertical: 2,
    marginRight: spacing.sm,
    marginBottom: spacing.xs,
  },
  chipText: { color: colors.text, fontSize: font.tiny + 1, fontWeight: '600', lineHeight: 15 },
  genres: { color: colors.textDim, fontSize: font.small, marginTop: 2 },
  actions: { flexDirection: 'row', alignItems: 'center', marginTop: spacing.md },
  note: { color: colors.textDim, fontSize: font.small, marginTop: spacing.sm },
  noteError: { color: colors.danger },
  overview: { color: colors.text, fontSize: font.small + 1, lineHeight: 20, marginTop: spacing.md, opacity: 0.9 },
  people: { color: colors.text, fontSize: font.small, marginTop: spacing.sm, opacity: 0.85 },
  peopleLabel: { color: colors.textDim, fontWeight: '600' },
  dim: { color: colors.textDim, fontSize: font.body, padding: spacing.xl },
  error: { color: colors.danger, fontSize: font.body, padding: spacing.xl },
});
