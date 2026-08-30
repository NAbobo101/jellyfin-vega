import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { TVFocusGuideView } from '@amazon-devices/react-native-kepler';

import { Focusable } from './Focusable';
import type { SubtitleTrack } from '../api/playback';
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
 */
const VISIBLE_ROWS = 4;
const ROW_HEIGHT = 46;

type Entry = { key: string; label: string; value: number | null };

type Props = {
  tracks: SubtitleTrack[];
  current: number | null;
  onSelect: (streamIndex: number | null) => void;
};

export const SubtitleMenu = ({ tracks, current, onSelect }: Props) => {
  const entries = useMemo<Entry[]>(
    () => [
      { key: 'off', label: 'Desligada', value: null },
      ...tracks.map(t => ({
        key: String(t.streamIndex),
        label: t.label,
        value: t.streamIndex,
      })),
    ],
    [tracks],
  );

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

  const aoFocar = useCallback((index: number) => {
    setFocado(index);

    let proximo = topo.current;
    if (index < proximo) proximo = index;
    else if (index > proximo + VISIBLE_ROWS - 1) proximo = index - VISIBLE_ROWS + 1;

    if (proximo !== topo.current) {
      topo.current = proximo;
      // Sem animacao de proposito: num A55 a rolagem animada atrasa em relacao
      // ao repeat do direcional e o foco sai da janela.
      scroll.current?.scrollTo({ y: proximo * ROW_HEIGHT, animated: false });
    }
  }, []);

  const paginas = Math.ceil(entries.length / VISIBLE_ROWS);
  const pagina = Math.floor(focado / VISIBLE_ROWS) + 1;

  return (
    <View style={styles.menu}>
      <View style={styles.header}>
        <Text style={styles.title}>Legendas</Text>
        <Text style={styles.counter}>
          {focado + 1}/{entries.length} · pag. {pagina} de {paginas}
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
              <Focusable
                label={`${entry.value === current ? '● ' : ''}${entry.label}`}
                hasTVPreferredFocus={index === inicial}
                variant="ghost"
                onFocus={() => aoFocar(index)}
                onPress={() => onSelect(entry.value)}
                style={styles.item}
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
    bottom: 160,
    zIndex: 6,
    // A tela tem 960 dp (escala 2x), entao 520 tomava mais da metade dela.
    width: 400,
    backgroundColor: 'rgba(0,0,0,0.92)',
    borderRadius: 8,
    padding: spacing.md,
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'baseline',
    marginBottom: spacing.sm,
  },
  title: { color: colors.text, fontSize: font.body, fontWeight: '600' },
  counter: { color: colors.textDim, fontSize: font.small },
  viewport: { height: VISIBLE_ROWS * ROW_HEIGHT },
  row: { height: ROW_HEIGHT, justifyContent: 'center' },
  item: { alignItems: 'flex-start' },
});
