/**
 * Legendas desenhadas por nos, em JavaScript.
 *
 * O caminho nativo (`addTextTrack` + `KeplerCaptionsView`) foi abandonado depois
 * de medir que ele depende de um flag de sistema que o app NAO consegue ligar:
 *
 *     vdcm set com.amazon.devconf/system/accessibility/ClosedCaptioningEnabled 1
 *     -> No permission for operation        (somos app_user, uid 5000)
 *
 * Esse flag vem `DISABLED` de fabrica. Mesmo que alguem o ligue nesta TV, o app
 * continuaria sem legenda em qualquer outro aparelho - e o log nativo confirmou
 * que o motor de legendas nunca sequer roda: nenhum parsing, nenhum
 * `enableTextTrack`, nada.
 *
 * Buscando e desenhando por conta propria, saem do caminho de uma vez o flag, o
 * BOM que o Jellyfin manda no WebVTT, os blocos `Region:` (que o Vega lista como
 * nao suportados) e as cue settings. Nada disso passa mais por aqui.
 */

export type Cue = {
  /** Em segundos, para comparar direto com o currentTime do player. */
  start: number;
  end: number;
  text: string;
};

/**
 * `HH:MM:SS,mmm` (SRT) ou `HH:MM:SS.mmm` (VTT). As horas sao opcionais no VTT.
 * Devolve NaN no que nao casar, e quem chama descarta a cue.
 */
const parseTimestamp = (raw: string): number => {
  const m = raw.trim().match(/^(?:(\d+):)?(\d{1,2}):(\d{2})[.,](\d{1,3})$/);
  if (!m) return NaN;
  const [, h, min, s, ms] = m;
  return (
    Number(h ?? 0) * 3600 +
    Number(min) * 60 +
    Number(s) +
    Number(ms.padEnd(3, '0')) / 1000
  );
};

/**
 * Tira o que atrapalha antes de separar em blocos.
 *
 * O BOM e o motivo pelo qual o parser nativo do Vega provavelmente engasgava:
 * pela especificacao do WebVTT, um parser que nao reconhece a assinatura ABORTA
 * em silencio - e `﻿WEBVTT` nao casa com `WEBVTT`. Aqui e so remover.
 */
const normalize = (raw: string): string =>
  raw
    .replace(/^﻿/, '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n');

/** Marcacao que o Jellyfin deixa passar e que nao temos como estilizar. */
const stripMarkup = (text: string): string =>
  text
    .replace(/<[^>]+>/g, '')
    .replace(/\{\\[^}]*\}/g, '') // override de posicao do ASS: {\an8}
    .trim();

/**
 * Le SRT e WebVTT com o mesmo codigo.
 *
 * Os dois sao blocos separados por linha em branco, cada um com uma linha de
 * tempos `inicio --> fim` e o texto embaixo. O que difere e ruido que da para
 * ignorar: o cabecalho `WEBVTT`, os blocos `Region:`/`STYLE`/`NOTE`, o numero
 * sequencial do SRT e as cue settings depois do tempo final.
 */
export const parseSubtitles = (raw: string): Cue[] => {
  const cues: Cue[] = [];

  for (const block of normalize(raw).split(/\n{2,}/)) {
    const lines = block.split('\n').filter(l => l.trim() !== '');
    if (lines.length === 0) continue;

    // Cabecalho e blocos que nao sao cue.
    const head = lines[0].trim();
    if (/^(WEBVTT|Region:|STYLE|NOTE)/i.test(head)) continue;

    const timingIndex = lines.findIndex(l => l.includes('-->'));
    if (timingIndex < 0) continue;

    // Tudo depois do tempo final e cue settings (`region:... line:90%`): fora.
    const [startRaw, restRaw] = lines[timingIndex].split('-->');
    const start = parseTimestamp(startRaw);
    const end = parseTimestamp((restRaw ?? '').trim().split(/\s+/)[0] ?? '');
    if (Number.isNaN(start) || Number.isNaN(end) || end <= start) continue;

    const text = stripMarkup(lines.slice(timingIndex + 1).join('\n'));
    if (text) cues.push({ start, end, text });
  }

  return cues.sort((a, b) => a.start - b.start);
};

/**
 * Cue ativa no instante dado, ou null.
 *
 * Busca binaria porque isto roda a cada `timeupdate` (~4x/s) e um filme pode ter
 * mais de mil cues - numa CPU A55 sem JIT, varrer a lista inteira nao e de graca.
 */
export const cueAt = (cues: Cue[], seconds: number): Cue | null => {
  let lo = 0;
  let hi = cues.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const cue = cues[mid];
    if (seconds < cue.start) hi = mid - 1;
    else if (seconds >= cue.end) lo = mid + 1;
    else return cue;
  }
  return null;
};
