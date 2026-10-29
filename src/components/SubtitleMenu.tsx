import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Image, ScrollView, StyleSheet, Text, View } from 'react-native';
import { TVFocusGuideView } from '@amazon-devices/react-native-kepler';

import { icons } from '../assets';
import { Focusable } from './Focusable';
import { say } from '../debug/log';
import { colors, font, spacing } from '../theme';

/**
 * Seletor de legendas.
 *
 * A versao anterior despejava TODAS as faixas num `View` sem rolagem. Num item
 * com 92 legendas - numero real da biblioteca - a lista passava da tela e nao
 * havia como alcancar o fim nem com o controle fisico.
 *
 * Aqui a janela e fixa em quatro linhas e rola de uma em uma conforme o foco
 * anda, em vez de saltar de quatro em quatro: saltar faz o item focado trocar de
 * posicao na tela a cada passo, e num controle remoto isso desorienta. A conta de
 * pagina fica no cabecalho, para dar a nocao de tamanho que a rolagem sozinha
 * esconde.
 *
 * O mesmo menu lista as faixas de audio (`kind="audio"`): a linha "Audio" no
 * topo das legendas abre essa lista. Um menu so, aberto pelo ↑, como antes.
 */
const VISIBLE_ROWS = 4;
const ROW_HEIGHT = 46;

type Entry = { key: string; label: string; value: number | null | 'reload' | 'sync' | 'audio' };

/** O que o menu precisa de uma faixa (legenda ou audio). */
type Track = { streamIndex: number; label: string };

/** "+0,50 s" / "−1,25 s" / "0,00 s". */
export const formatDelay = (seconds: number) =>
  `${seconds > 0 ? '+' : seconds < 0 ? '−' : ''}${Math.abs(seconds).toFixed(2).replace('.', ',')} s`;

type Props = {
  /** 'audio': so as faixas, sem "Desligada", sincronia nem recarregar. */
  kind?: 'subtitles' | 'audio';
  tracks: Track[];
  current: number | null;
  onSelect: (streamIndex: number | null) => void;
  /** Abre a lista de audio. So aparece com mais de uma faixa de audio. */
  onAudio?: () => void;
  /** Faixa de audio atual, para a linha "Audio · ..." das legendas. */
  audioLabel?: string;
  /**
   * Relista as faixas do item. No catalogo sob demanda a legenda real pode
   * chegar depois do inicio do filme.
   */
  onReload?: () => void;
  reloading?: boolean;
  /** Abre a barra de sincronia (o filme volta a rodar enquanto se ajusta). */
  onSync?: () => void;
  /** Sincronia atual em segundos (+ = legenda mais tarde). */
  delay?: number;
};

export const SubtitleMenu = ({
  kind = 'subtitles',
  tracks,
  current,
  onSelect,
  onAudio,
  audioLabel,
  onReload,
  reloading,
  onSync,
  delay = 0,
}: Props) => {
  const entries = useMemo<Entry[]>(() => {
    const list: Entry[] = tracks.map(t => ({
      key: String(t.streamIndex),
      label: t.label,
      value: t.streamIndex,
    }));
    if (kind === 'audio') return list;
    return [
      // No topo: e a troca que se procura logo ao abrir (filme no idioma errado).
      ...(onAudio
        ? [{ key: 'audio', label: `Áudio · ${audioLabel ?? '—'}`, value: 'audio' as const }]
        : []),
      { key: 'off', label: 'Desligada', value: null },
      ...list,
      // Sincronia so faz sentido com uma legenda ligada.
      ...(onSync && current != null
        ? [{ key: 'sync', label: `Sincronia: ${formatDelay(delay)}`, value: 'sync' as const }]
        : []),
      ...(onReload
        ? [{ key: 'reload', label: reloading ? 'Recarregando…' : 'Recarregar legendas', value: 'reload' as const }]
        : []),
    ];
  }, [kind, tracks, onAudio, audioLabel, onReload, reloading, onSync, current, delay]);

  const inicial = Math.max(
    0,
    entries.findIndex(e => e.value === current),
  );

  const scroll = useRef<ScrollView>(null);
  // Primeira linha visivel. Em ref, e nao em estado: muda a cada movimento de
  // foco e nao precisa re-renderizar a lista, so rolar.
  const topo = useRef(Math.max(0, inicial - VISIBLE_ROWS + 1));
  const [focado, setFocado] = useState(inicial);

  // A faixa ativa pode estar bem abaixo; abrir o menu ja mostrando ela.
  useEffect(() => {
    if (topo.current > 0) {
      scroll.current?.scrollTo({ y: topo.current * ROW_HEIGHT, animated: false });
    }
  }, []);

  // O foco vai ao log, como no OptionMenu: a bateria so aperta OK depois de ler
  // em qual linha esta (Audio, uma faixa, Sincronia...).
  const aoFocar = useCallback((index: number) => {
    setFocado(index);
    say(`faixas: foco ${entries[index]?.label ?? index}`);

    let proximo = topo.current;
    if (index < proximo) proximo = index;
    else if (index > proximo + VISIBLE_ROWS - 1) proximo = index - VISIBLE_ROWS + 1;

    if (proximo !== topo.current) {
      topo.current = proximo;
      // Sem animacao de proposito: num A55 a rolagem animada atrasa em relacao
      // ao repeat do direcional e o foco sai da janela.
      scroll.current?.scrollTo({ y: proximo * ROW_HEIGHT, animated: false });
    }
  }, [entries]);

  const paginas = Math.ceil(entries.length / VISIBLE_ROWS);
  const pagina = Math.floor(focado / VISIBLE_ROWS) + 1;

  return (
    <View style={styles.menu}>
      <View style={styles.header}>
        <View style={styles.titleRow}>
          <Image
            source={kind === 'audio' ? icons.audio : icons.subtitles}
            style={styles.titleIcon}
          />
          <Text style={styles.title}>{kind === 'audio' ? 'Áudio' : 'Legendas'}</Text>
        </View>
        <Text style={styles.counter}>
          {focado + 1}/{entries.length} · pág. {pagina} de {paginas}
        </Text>
      </View>

      <TVFocusGuideView autoFocus trapFocusUp trapFocusDown>
        <ScrollView
          ref={scroll}
          style={styles.viewport}
          showsVerticalScrollIndicator={false}
          // A rolagem e conduzida pelo foco; o dedo nao existe nesta tela.
          scrollEnabled={false}
        >
          {entries.map((entry, index) => (
            <View key={entry.key} style={styles.row}>
              {/* A faixa ativa ganha o check; as outras recuam o mesmo tanto para
                  os nomes ficarem alinhados. */}
              <Focusable
                label={entry.label}
                icon={
                  entry.value === 'reload'
                    ? 'replay'
                    : entry.value === 'sync'
                      ? 'forward'
                      : entry.value === 'audio'
                        ? 'audio'
                        : entry.value === current
                          ? 'check'
                          : undefined
                }
                hasTVPreferredFocus={index === inicial}
                variant="ghost"
                onFocus={() => aoFocar(index)}
                onPress={() =>
                  entry.value === 'reload'
                    ? onReload?.()
                    : entry.value === 'sync'
                      ? onSync?.()
                      : entry.value === 'audio'
                        ? onAudio?.()
                        : onSelect(entry.value)
                }
                contentStyle={[
                  styles.item,
                  entry.value !== current &&
                    entry.value !== 'reload' &&
                    entry.value !== 'sync' &&
                    entry.value !== 'audio' &&
                    styles.itemIndent,
                ]}
              />
            </View>
          ))}
        </ScrollView>
      </TVFocusGuideView>
    </View>
  );
};

const styles = StyleSheet.create({
  menu: {
    position: 'absolute',
    right: spacing.xl,
    bottom: 150,
    zIndex: 6,
    // A tela tem 960 dp (escala 2x), entao 520 tomava mais da metade dela.
    width: 380,
    backgroundColor: 'rgba(20,20,20,0.94)',
    borderRadius: 10,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.08)',
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.md,
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: spacing.sm,
    paddingHorizontal: spacing.xs,
  },
  titleRow: { flexDirection: 'row', alignItems: 'center' },
  titleIcon: { width: 18, height: 18, marginRight: spacing.sm, tintColor: colors.accent },
  title: { color: colors.text, fontSize: font.heading, fontWeight: '600' },
  counter: { color: colors.textFaint, fontSize: font.tiny + 1 },
  viewport: { height: VISIBLE_ROWS * ROW_HEIGHT },
  row: { height: ROW_HEIGHT, justifyContent: 'center' },
  item: { justifyContent: 'flex-start', paddingHorizontal: spacing.md },
  itemIndent: { paddingLeft: spacing.md + 22 },
});
