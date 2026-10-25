import { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { BaseItemKind, type BaseItemDto } from '@jellyfin/sdk/lib/generated-client/models';

import { OnDemandError, fetchSeriesCompletion, startSeriesCompletion } from '../api/onDemand';
import { say } from '../debug/log';

const POLL_MS = 4000;
const DEADLINE_MS = 20 * 60_000;
/** Quanto tempo a faixa "N episodios novos" fica na tela. */
const BANNER_MS = 6000;

/**
 * Completar serie do catalogo: ao abrir a pagina de QUALQUER serie, um POST
 * completar. O app nao sabe se a serie e do catalogo - o servidor decide:
 * 422 e serie local (silencio), 202 comecou a pesquisar o que falta.
 *
 * A consulta para quando o servidor diz que acabou (`estado` "pronto" ou
 * "erro"), em 20 min, ou quando a tela fecha. Cada vez que `encontrados` cresce,
 * recarrega temporadas e episodios e mostra a faixa. Sem o `estado`, uma serie
 * a que nao faltava nada era consultada a cada 4 s pelos 20 min inteiros.
 *
 * Uma chamada por abertura de pagina, nunca em loop: o efeito depende so do id,
 * e voltar do Player nao remonta a tela. O servidor so pesquisa de novo a mesma
 * serie a cada 7 dias.
 *
 * Devolve quantos episodios novos mostrar na faixa (null = nenhuma faixa).
 */
export const useSeriesCompletion = (series: BaseItemDto | undefined, userId: string): number | null => {
  const queryClient = useQueryClient();
  const [found, setFound] = useState<number | null>(null);
  const seriesId = series?.Type === BaseItemKind.Series ? series.Id ?? null : null;
  const tvdb = seriesId ? series?.ProviderIds?.Tvdb ?? null : null;

  useEffect(() => {
    if (!seriesId) return;
    let alive = true;
    let polling = false;
    let timer: ReturnType<typeof setTimeout> | null = null;

    void (async () => {
      const status = await startSeriesCompletion(seriesId).catch(() => null);
      if (!alive) return;
      if (status === 422) {
        say('completar: 422 (serie local)');
        return;
      }
      if (status !== 202) {
        say(`completar: HTTP ${status ?? '-'}, nada a acompanhar`);
        return;
      }
      if (!tvdb) {
        say('completar: 202, mas a serie nao tem ProviderIds.Tvdb - sem consulta');
        return;
      }
      say(`completar: 202, consultando tvdb=${tvdb} a cada ${POLL_MS / 1000} s`);
      polling = true;
      const t0 = Date.now();
      let polls = 0;
      let shown = 0;
      while (alive && Date.now() - t0 < DEADLINE_MS) {
        await new Promise<void>(resolve => {
          timer = setTimeout(resolve, POLL_MS);
        });
        if (!alive) return;
        try {
          const { encontrados, estado, detalhe } = await fetchSeriesCompletion(String(tvdb));
          polls++;
          if (!alive) return;
          if (typeof encontrados === 'number' && encontrados > shown) {
            shown = encontrados;
            say(`completar: ${encontrados} episodios novos apos ${polls} consultas`);
            void queryClient.invalidateQueries({ queryKey: ['seasons', seriesId] });
            void queryClient.invalidateQueries({ queryKey: ['episodes', seriesId] });
            void queryClient.invalidateQueries({ queryKey: ['seriesNextUp', userId, seriesId] });
            setFound(encontrados);
          }
          if (estado === 'pronto' || estado === 'erro') {
            polling = false;
            say(`completar: ${estado} apos ${polls} consultas, ${encontrados ?? 0} novos (${detalhe ?? '-'})`);
            return;
          }
        } catch (err) {
          // Rede: tenta na proxima volta. Resposta HTTP de erro: para.
          if (err instanceof OnDemandError && err.status != null) {
            polling = false;
            return;
          }
        }
      }
      polling = false;
      if (alive) say(`completar: nada novo em ${polls} consultas`);
    })();

    return () => {
      alive = false;
      if (timer) clearTimeout(timer);
      if (polling) say('completar: tela fechada, consulta parou');
    };
  }, [seriesId, tvdb, userId, queryClient]);

  useEffect(() => {
    if (found == null) return;
    const timer = setTimeout(() => setFound(null), BANNER_MS);
    return () => clearTimeout(timer);
  }, [found]);

  return found;
};
