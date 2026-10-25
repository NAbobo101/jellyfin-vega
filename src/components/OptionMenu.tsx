import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Image, ScrollView, StyleSheet, Text, View } from 'react-native';
import { TVFocusGuideView } from '@amazon-devices/react-native-kepler';

import { icons, type IconName } from '../assets';
import { Focusable } from './Focusable';
import { say } from '../debug/log';
import { colors, font, spacing } from '../theme';

/**
 * Menu de escolha unica para o controle remoto: ordenacao, filtro, genero.
 *
 * Mesmo desenho do SubtitleMenu, que ja foi medido na TV: janela de altura fixa
 * que rola de uma em uma linha conforme o foco anda (pular de pagina em pagina
 * desorienta no controle), sem rolagem animada (atrasa em relacao ao repeat do
 * direcional) e com a contagem de posicao no cabecalho. A opcao ativa ganha o
 * check e o foco ao abrir.
 */
const VISIBLE_ROWS = 6;
const ROW_HEIGHT = 42;

export type MenuOption = { key: string; label: string };

type Props = {
  title: string;
  icon: IconName;
  options: MenuOption[];
  selected: string;
  onSelect: (key: string) => void;
  /** Texto no lugar da lista enquanto as opcoes carregam (ex.: generos). */
  loadingLabel?: string | null;
};

export const OptionMenu = ({ title, icon, options, selected, onSelect, loadingLabel }: Props) => {
  const inicial = Math.max(
    0,
    options.findIndex(o => o.key === selected),
  );
  const scroll = useRef<ScrollView>(null);
  const topo = useRef(Math.max(0, inicial - VISIBLE_ROWS + 1));
  const [focado, setFocado] = useState(inicial);

  // A opcao ativa pode estar bem abaixo: abrir ja mostrando ela.
  useEffect(() => {
    if (topo.current > 0) {
      scroll.current?.scrollTo({ y: topo.current * ROW_HEIGHT, animated: false });
    }
    // Os testes automaticos so escolhem depois de ler que o menu abriu e qual
    // opcao esta focada (ver tools/e2e).
    if (!loadingLabel && options.length > 0) say(`menu: ${title} aberto (${options.length} opcoes)`);
  }, [options.length, loadingLabel, title]);

  const aoFocar = useCallback((index: number) => {
    say(`menu: foco ${options[index]?.label ?? index}`);
    setFocado(index);
    let proximo = topo.current;
    if (index < proximo) proximo = index;
    else if (index > proximo + VISIBLE_ROWS - 1) proximo = index - VISIBLE_ROWS + 1;
    if (proximo !== topo.current) {
      topo.current = proximo;
      scroll.current?.scrollTo({ y: proximo * ROW_HEIGHT, animated: false });
    }
  }, [options]);

  return (
    <View style={styles.menu}>
      <View style={styles.header}>
        <View style={styles.titleRow}>
          <Image source={icons[icon]} style={styles.titleIcon} />
          <Text style={styles.title}>{title}</Text>
        </View>
        {options.length > 0 ? (
          <Text style={styles.counter}>
            {focado + 1}/{options.length}
          </Text>
        ) : null}
      </View>

      {loadingLabel ? (
        <Text style={styles.loading}>{loadingLabel}</Text>
      ) : (
        <TVFocusGuideView autoFocus trapFocusUp trapFocusDown trapFocusLeft trapFocusRight>
          <ScrollView
            ref={scroll}
            style={{ height: Math.min(options.length, VISIBLE_ROWS) * ROW_HEIGHT }}
            showsVerticalScrollIndicator={false}
            // A rolagem e conduzida pelo foco; o dedo nao existe nesta tela.
            scrollEnabled={false}
          >
            {options.map((option, index) => (
              <View key={option.key} style={styles.row}>
                <Focusable
                  label={option.label}
                  icon={option.key === selected ? 'check' : undefined}
                  hasTVPreferredFocus={index === inicial}
                  variant="ghost"
                  onFocus={() => aoFocar(index)}
                  onPress={() => onSelect(option.key)}
                  contentStyle={[styles.item, option.key !== selected && styles.itemIndent]}
                />
              </View>
            ))}
          </ScrollView>
        </TVFocusGuideView>
      )}
    </View>
  );
};

const styles = StyleSheet.create({
  menu: {
    position: 'absolute',
    right: spacing.xl,
    top: 96,
    zIndex: 6,
    width: 340,
    backgroundColor: 'rgba(20,20,20,0.97)',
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
  loading: { color: colors.textDim, fontSize: font.body, padding: spacing.sm },
  row: { height: ROW_HEIGHT, justifyContent: 'center' },
  item: { justifyContent: 'flex-start', paddingHorizontal: spacing.md },
  itemIndent: { paddingLeft: spacing.md + 22 },
});
