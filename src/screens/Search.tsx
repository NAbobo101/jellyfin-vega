import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Image, ScrollView, StyleSheet, Text, View } from 'react-native';
import { TextInput } from '@amazon-devices/react-native-kepler';
import { useNavigation } from '@amazon-devices/react-navigation__native';
import { useQuery } from '@tanstack/react-query';
import { BaseItemKind, type BaseItemDto } from '@jellyfin/sdk/lib/generated-client/models';

import { searchItems } from '../api/library';
import { kindOf, searchOnDemand, type OnDemandCard } from '../api/onDemand';
import { icons } from '../assets';
import { OnDemandRow } from '../components/OnDemandCards';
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
/** Fora da biblioteca a busca e mais cara (TMDb + YTS no servidor): espera e minimo maiores. */
const ONDEMAND_DEBOUNCE_MS = 700;
const ONDEMAND_MIN_CHARS = 3;

type OnDemandResult = {
  term: string;
  loading: boolean;
  cards: OnDemandCard[];
  error: string | null;
};
const ONDEMAND_IDLE: OnDemandResult = { term: '', loading: false, cards: [], error: null };

const GROUPS: { type: BaseItemKind; label: string; shape: CardShape }[] = [
  { type: BaseItemKind.Movie, label: 'Filmes', shape: 'portrait' },
  { type: BaseItemKind.Series, label: 'Séries', shape: 'portrait' },
  { type: BaseItemKind.Episode, label: 'Episódios', shape: 'landscape' },
  // Os jogos de Esportes. Por ultimo: a bateria desce as linhas na ordem do log.
  { type: BaseItemKind.Video, label: 'Vídeos', shape: 'landscape' },
];

/**
 * Busca no servidor inteiro: filmes, series, episodios e videos avulsos por nome.
 *
 * O campo usa o teclado do sistema (meia tela), como o login. Os resultados
 * chegam enquanto se digita, 600 ms depois da ultima letra - cada letra nao vira
 * um pedido. ↓ sai do teclado para as linhas de resultado; OK abre os Detalhes
 * (nada toca daqui).
 *
 * Abaixo da biblioteca, a secao "Fora da biblioteca": o que o servidor consegue
 * por no catalogo sob demanda (api/onDemand.ts). O estado dela fica SO nesta
 * tela, sem React Query: o cartao traz o campo `pedido`, e a verdade sobre um
 * pedido e sempre a do servidor, nao um cache de uma hora.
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

  // --- fora da biblioteca ---------------------------------------------------------
  // Contador de geracao: cada busca nova incrementa, e so a resposta da geracao
  // atual entra na tela. A primeira busca de um termo leva segundos; sem isso a
  // resposta de "trop" podia chegar depois da de "tropa de elite" e sobrescreve-la.
  const [onDemand, setOnDemand] = useState<OnDemandResult>(ONDEMAND_IDLE);
  const generation = useRef(0);
  const lastRemote = useRef('');
  const runOnDemand = useCallback((raw: string) => {
    const t = raw.trim();
    if (t === lastRemote.current) return;
    lastRemote.current = t;
    const gen = ++generation.current;
    if (t.length < ONDEMAND_MIN_CHARS) {
      setOnDemand(ONDEMAND_IDLE);
      return;
    }
    setOnDemand({ term: t, loading: true, cards: [], error: null });
    searchOnDemand(t)
      .then(cards => {
        if (gen !== generation.current) {
          say(`sobdemanda: resposta velha descartada ('${t}', geracao ${gen})`);
          return;
        }
        setOnDemand({ term: t, loading: false, cards, error: null });
        const series = cards.filter(c => kindOf(c) === 'serie').length;
        say(`Busca sob demanda: ${cards.length} cartoes (filmes=${cards.length - series} series=${series})`);
      })
      .catch(err => {
        if (gen !== generation.current) return;
        lastRemote.current = ''; // o "Buscar" do teclado tenta de novo o mesmo termo
        setOnDemand({ term: t, loading: false, cards: [], error: String(err?.message ?? err) });
      });
  }, []);
  useEffect(() => {
    const timer = setTimeout(() => runOnDemand(text), ONDEMAND_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [text, runOnDemand]);
  // Tela fechada: qualquer resposta que ainda chegue e descartada.
  useEffect(
    () => () => {
      generation.current++;
    },
    [],
  );

  const openOnDemand = useCallback(
    (card: OnDemandCard) => {
      const kind = kindOf(card);
      say(`Search -> OnDemand: ${card.nome} (${card.imdb}) tipo=${kind} pedido=${card.pedido ?? '-'}`);
      navigation.navigate('OnDemand', {
        imdb: card.imdb,
        tipo: kind === 'serie' ? 'serie' : undefined,
        pedido: card.pedido ?? null,
      });
    },
    [navigation],
  );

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
          ? `Nada na biblioteca para "${term}".`
          : `${total} resultado${total === 1 ? '' : 's'} na biblioteca para "${term}"`;

  const onDemandStatus = !onDemand.term
    ? null
    : onDemand.loading
      ? 'Procurando fora da biblioteca…'
      : onDemand.error
        ? onDemand.error
        : onDemand.cards.length === 0
          ? `Nada fora da biblioteca para "${onDemand.term}".`
          : null;

  return (
    <FocusScope.Provider value={focusScope}>
      <View style={styles.screen}>
        <View style={styles.kickerRow}>
          <Image source={icons.search} style={styles.kickerIcon} />
          <Text style={styles.kicker}>Buscar na biblioteca e fora dela</Text>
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
          onSubmitEditing={() => {
            setTerm(text.trim());
            runOnDemand(text);
          }}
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

          {onDemand.term ? (
            <View style={styles.onDemand}>
              <OnDemandRow
                title={`Fora da biblioteca: assistir sob demanda · ${onDemand.cards.length}`}
                cards={onDemand.cards}
                onSelect={openOnDemand}
              />
              {onDemandStatus ? (
                <>
                  <Text style={styles.sectionTitle}>Fora da biblioteca: assistir sob demanda</Text>
                  <Text style={[styles.status, onDemand.error ? styles.statusError : null]}>
                    {onDemandStatus}
                  </Text>
                </>
              ) : null}
            </View>
          ) : null}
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
  onDemand: { marginTop: spacing.sm },
  sectionTitle: { color: colors.text, fontSize: font.heading, fontWeight: '600' },
  resultsContent: { paddingBottom: spacing.xl },
});
