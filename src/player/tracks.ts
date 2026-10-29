// Escolha de faixa de audio, sem dependencia de React nem do SDK: roda em Node
// (test/tracks.node.js).

/** O que interessa de um MediaStream do Jellyfin. */
export type StreamLike = {
  Type?: string | null;
  Index?: number | null;
  Language?: string | null;
  IsDefault?: boolean | null;
};

/**
 * Faixa de audio do proximo episodio no MESMO idioma que o usuario escolheu no
 * atual. Medido: Succession T4E2 tem Turco como faixa padrao e Ingles como a
 * segunda; sem levar a escolha adiante, cada episodio voltaria ao turco.
 *
 * null = deixar o servidor escolher pelas preferencias do usuario: sem idioma,
 * sem streams (item .strm do catalogo, que so conhece as faixas depois do
 * PlaybackInfo) ou nenhuma faixa naquele idioma.
 */
export const pickAudioIndex = (
  streams: StreamLike[] | null | undefined,
  language: string | null | undefined,
): number | null => {
  const lang = (language ?? '').trim().toLowerCase();
  if (!lang) return null;
  const same = (streams ?? []).filter(
    s => s.Type === 'Audio' && s.Index != null && (s.Language ?? '').toLowerCase() === lang,
  );
  if (same.length === 0) return null;
  return (same.find(s => s.IsDefault) ?? same[0]).Index ?? null;
};
