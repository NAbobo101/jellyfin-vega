/**
 * Trechos marcados de um video (media segments do Jellyfin 10.11, alimentados
 * pelo plugin Intro Skipper do servidor) e as decisoes que o player toma com
 * eles: quando mostrar "Pular introducao" e quando mostrar o proximo episodio.
 *
 * Puro de proposito, sem React nem rede: e o pedaco testavel em Node
 * (test/segments.node.js), como o parser de legendas.
 */

export type SegmentKind = 'Intro' | 'Outro' | 'Recap' | 'Preview';

/** Tempos em segundos de FILME (os ticks do servidor / 10.000.000). */
export type Segment = { id: string; kind: SegmentKind; start: number; end: number };

/** Os trechos que viram botao de pular. O Outro de episodio vira o cartao do proximo. */
export const SKIPPABLE: SegmentKind[] = ['Intro', 'Recap', 'Preview'];

/** O botao some antes do fim do trecho: pular para 1 s adiante nao vale o seek. */
export const SKIP_END_MARGIN = 1;

/** Sem Outro, o cartao do proximo aparece neste tanto antes do fim. */
export const NEXT_FALLBACK_SECONDS = 30;

export const SKIP_LABEL: Record<SegmentKind, string> = {
  Intro: 'Pular introdução',
  Recap: 'Pular resumo',
  Preview: 'Pular prévia',
  Outro: 'Pular créditos',
};

/** Aviso do pulo automatico. */
export const SKIPPED_LABEL: Record<SegmentKind, string> = {
  Intro: 'Introdução pulada',
  Recap: 'Resumo pulado',
  Preview: 'Prévia pulada',
  Outro: 'Créditos pulados',
};

/** Botao do aviso que desfaz o pulo automatico. */
export const UNDO_LABEL: Record<SegmentKind, string> = {
  Intro: 'Voltar à introdução',
  Recap: 'Voltar ao resumo',
  Preview: 'Voltar à prévia',
  Outro: 'Voltar aos créditos',
};

const KINDS = new Set<string>(['Intro', 'Outro', 'Recap', 'Preview']);
const TICKS_PER_SECOND = 10_000_000;

/** Resposta crua do servidor -> trechos validos, em ordem. Tipo desconhecido fica de fora. */
export const toSegments = (
  items: { Id?: string; Type?: string; StartTicks?: number; EndTicks?: number }[],
): Segment[] =>
  items
    .filter(i => KINDS.has(String(i.Type)) && i.StartTicks != null && i.EndTicks != null)
    .map((i, n) => ({
      id: i.Id ?? `${i.Type}-${n}`,
      kind: i.Type as SegmentKind,
      start: i.StartTicks! / TICKS_PER_SECOND,
      end: i.EndTicks! / TICKS_PER_SECOND,
    }))
    .filter(s => s.end > s.start)
    .sort((a, b) => a.start - b.start);

/**
 * O trecho pulavel em que a posicao esta: [inicio, fim - 1 s). `kinds` permite
 * incluir o Outro (filme: "Pular creditos").
 */
export const skippableAt = (
  segments: Segment[],
  position: number,
  kinds: SegmentKind[] = SKIPPABLE,
): Segment | null =>
  segments.find(
    s => kinds.includes(s.kind) && position >= s.start && position < s.end - SKIP_END_MARGIN,
  ) ?? null;

/**
 * Onde aparece o cartao do proximo episodio: no inicio do Outro; sem Outro, 30 s
 * antes do fim. Sem duracao conhecida (ou video curto demais), nao ha gatilho.
 */
export const nextTriggerAt = (segments: Segment[], runtime: number): number | null => {
  const outro = segments.find(s => s.kind === 'Outro');
  if (outro) return outro.start;
  if (Number.isFinite(runtime) && runtime > NEXT_FALLBACK_SECONDS * 2) {
    return runtime - NEXT_FALLBACK_SECONDS;
  }
  return null;
};

/** "S04E03". Sem numeracao, o que houver. */
export const episodeTag = (season?: number | null, episode?: number | null): string | null => {
  const two = (n: number) => String(n).padStart(2, '0');
  if (season != null && episode != null) return `S${two(season)}E${two(episode)}`;
  if (episode != null) return `E${two(episode)}`;
  return null;
};

/** Quantos autoplays seguidos sem nenhuma tecla antes de perguntar "Ainda esta assistindo?". */
export const STILL_WATCHING_AFTER = 3;

/**
 * `autoRun`: quantos episodios seguidos entraram por autoplay ate este.
 * `interacted`: se houve alguma tecla neste episodio.
 */
export const shouldAskStillWatching = (autoRun: number, interacted: boolean): boolean =>
  !interacted && autoRun >= STILL_WATCHING_AFTER;

/** O `autoRun` do proximo episodio quando ele entra pelo autoplay. */
export const nextAutoRun = (autoRun: number, interacted: boolean): number =>
  (interacted ? 0 : autoRun) + 1;

/** Para o log: "Intro 164.2-252.4, Outro 3169.0-3195.3". */
export const describeSegments = (segments: Segment[]): string =>
  segments.length
    ? segments.map(s => `${s.kind} ${s.start.toFixed(1)}-${s.end.toFixed(1)}`).join(', ')
    : 'nenhum';
