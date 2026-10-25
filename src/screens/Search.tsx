import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Image, ScrollView, StyleSheet, Text, View } from 'react-native';
import { TextInput } from '@amazon-devices/react-native-kepler';
import { useNavigation } from '@amazon-devices/react-navigation__native';
import { useQuery } from '@tanstack/react-query';
import { BaseItemKind, type BaseItemDto } from '@jellyfin/sdk/lib/generated-client/models';

import { searchItems } from '../api/library';
import { icons } from '../assets';
import { Row } from '../components/Row';
import type { CardShape } from '../components/Poster';
import { say, sayMem } from '../debug/log';
import { FocusScope, useFocusMemory } from '../hooks/useFocusMemory';
import type { Nav } from '../navigation';
import { useSession } from '../store/session';
import { colors, font, radius, spacing } from '../theme';

/** Espera depois da ultima letra antes de perguntar ao servidor. */
const SEARCH_DEBOUNCE_MS = 600;
const MIN_CHARS = 2;

const GROUPS: { type: BaseItemKind; label: string; shape: CardShape }[] = [
  { type: BaseItemKind.Movie, label: 'Filmes', shape: 'portrait' },
  { type: BaseItemKind.Series, label: 'Séries', shape: 'portrait' },
  { type: BaseItemKind.Episode, label: 'Episódios', shape: 'landscape' },
];

/**
 * Busca no servidor inteiro: filmes, series e episodios por nome.
 *
 * O campo usa o teclado do sistema (meia tela), como o login. Os resultados
 * chegam enquanto se digita, 600 ms depois da ultima letra - cada letra nao vira
 * um pedido. ↓ sai do teclado para as linhas de resultado; OK abre os Detalhes
 * (nada toca daqui).
 */
export const Search = () => {
  const navigation = useNavigation<Nav>();
  const userId = useSession(s => s.userId)!;
  const focusScope = useFocusMemory('busca');

  const [text, setText] = useState('');
  const [term, setTerm] = useState('');
  useEffect(() => {
    const timer = setTimeout(() => setTerm(text.trim()), SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [text]);

  useEffect(() => {
    say('tela Search');
    sayMem('Search');
  }, []);

  const enabled = term.length >= MIN_CHARS;
  const results = useQuery({
    queryKey: ['search', userId, term],
    queryFn: () => searchItems({ userId, term }),
    enabled,
    staleTime: 5 * 60_000,
  });

  const groups = useMemo(
    () =>
      GROUPS.map(g => ({ ...g, items: (results.data ?? []).filter(i => i.Type === g.type) })).filter(
        g => g.items.length > 0,
      ),
    [results.data],
  );

  // Quais linhas apareceram: os testes decidem por aqui quantas vezes descer.
  useEffect(() => {
    if (!results.data) return;
    say(`Busca linhas: ${groups.map(g => `${g.type === BaseItemKind.Series ? 'Series' : g.label}=${g.items.length}`).join(' ') || 'nenhuma'}`);
  }, [results.data, groups]);

  const openItem = useCallback(
    (item: BaseItemDto) => {
      if (!item.Id) return;
      say(`Search -> Details: ${item.Name} (${item.Id}) tipo=${item.Type}`);
      navigation.navigate('Details', { id: item.Id });
    },
    [navigation],
  );

  const total = results.data?.length ?? 0;
  const status = !enabled
    ? `Digite pelo menos ${MIN_CHARS} letras do título.`
    : results.isFetching
      ? 'Buscando…'
      : results.error
        ? `Não foi possível buscar: ${String((results.error as Error).message)}`
        : total === 0
          ? `Nada encontrado para "${term}".`
          : `${total} resultado${total === 1 ? '' : 's'} para "${term}"`;

  return (
    <FocusScope.Provider value={focusScope}>
      <View style={styles.screen}>
        <View style={styles.kickerRow}>
          <Image source={icons.search} style={styles.kickerIcon} />
          <Text style={styles.kicker}>Buscar em toda a biblioteca</Text>
        </View>
        <TextInput
          value={text}
          onChangeText={setText}
          placeholder="Título de filme, série ou episódio"
          placeholderTextColor={colors.textFaint}
          autoCapitalize="none"
          autoCorrect={false}
          returnKeyType="search"
          showSoftInputOnFocus
          keyboardUiMode="half-screen"
          auxOptions="title:Buscar no Jellyfin"
          hasTVPreferredFocus
          onSubmitEditing={() => setTerm(text.trim())}
          style={styles.input}
          testID="search_input"
        />
        <Text style={[styles.status, results.error ? styles.statusError : null]}>{status}</Text>

        <ScrollView
          style={styles.results}
          contentContainerStyle={styles.resultsContent}
          showsVerticalScrollIndicator={false}>
          {groups.map(g => (
            <Row
              key={g.type}
              rowKey={`search:${g.type}`}
              title={`${g.label} · ${g.items.length}`}
              items={g.items}
              shape={g.shape}
              onSelect={openItem}
            />
          ))}
        </ScrollView>
      </View>
    </FocusScope.Provider>
  );
};

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: colors.background,
    paddingHorizontal: spacing.xl,
    paddingTop: spacing.lg,
  },
  kickerRow: { flexDirection: 'row', alignItems: 'center', marginBottom: spacing.sm },
  kickerIcon: { width: 14, height: 14, marginRight: spacing.xs, tintColor: colors.textDim },
  kicker: { color: colors.textDim, fontSize: font.small },
  input: {
    height: 44,
    borderRadius: radius.button,
    backgroundColor: colors.surfaceAlt,
    color: colors.text,
    fontSize: font.heading,
    paddingHorizontal: spacing.md,
  },
  status: { color: colors.textDim, fontSize: font.small, marginTop: spacing.sm, marginBottom: spacing.sm },
  statusError: { color: colors.danger },
  results: { flex: 1 },
  resultsContent: { paddingBottom: spacing.xl },
});
