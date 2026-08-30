import React, { useCallback } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { TVFocusGuideView } from '@amazon-devices/react-native-kepler';
import { useNavigation } from '@amazon-devices/react-navigation__native';
import { useQuery } from '@tanstack/react-query';
import type { BaseItemDto } from '@jellyfin/sdk/lib/generated-client/models';

import { fetchNextUp, fetchResume, fetchViews } from '../api/library';
import { Focusable } from '../components/Focusable';
import { Row } from '../components/Row';
import { say } from '../debug/log';
import { useFocusMemory } from '../hooks/useFocusMemory';
import type { Nav } from '../navigation';
import { useSession } from '../store/session';
import { colors, font, spacing } from '../theme';

type Props = { onLogout: () => void };

export const Home = ({ onLogout }: Props) => {
  const navigation = useNavigation<Nav>();
  const userName = useSession(s => s.userName);
  const userId = useSession(s => s.userId)!;

  useFocusMemory();

  const views = useQuery({ queryKey: ['views'], queryFn: fetchViews });
  const resume = useQuery({
    queryKey: ['resume', userId],
    queryFn: () => fetchResume(userId),
  });
  const nextUp = useQuery({
    queryKey: ['nextUp', userId],
    queryFn: () => fetchNextUp(userId),
  });

  const openItem = useCallback(
    (item: BaseItemDto) => {
      if (!item.Id) return;
      say(`Home -> Details: ${item.Name} (${item.Id}) tipo=${item.Type}`);
      navigation.navigate('Details', { id: item.Id });
    },
    [navigation],
  );

  const loading = views.isLoading || resume.isLoading || nextUp.isLoading;
  const error = views.error ?? resume.error ?? nextUp.error;

  // Exatamente um elemento inicia com foco. Dois competindo causam flicker.
  const resumeHasItems = (resume.data?.length ?? 0) > 0;
  const nextUpHasItems = (nextUp.data?.length ?? 0) > 0;

  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.content}>
      <View style={styles.header}>
        <Text style={styles.title}>Ola, {userName || 'usuario'}</Text>
        <Focusable label="Sair" variant="ghost" onPress={onLogout} />
      </View>

      {error ? <Text style={styles.error}>{String((error as Error).message)}</Text> : null}
      {loading ? <Text style={styles.dim}>Carregando...</Text> : null}

      <Row
        title="Continuar assistindo"
        items={resume.data ?? []}
        onSelect={openItem}
        preferFocus={resumeHasItems}
      />
      <Row
        title="Proximos episodios"
        items={nextUp.data ?? []}
        onSelect={openItem}
        preferFocus={!resumeHasItems && nextUpHasItems}
      />

      <Text style={styles.sectionTitle}>Bibliotecas</Text>
      <TVFocusGuideView autoFocus trapFocusRight style={styles.libraries}>
        {views.data?.map((view, index) => (
          <Focusable
            key={view.Id}
            label={view.Name ?? 'Sem nome'}
            hasTVPreferredFocus={!resumeHasItems && !nextUpHasItems && index === 0}
            onPress={() => {
              say(`Home -> Library: ${view.Name} (${view.Id})`);
              navigation.navigate('Library', {
                id: view.Id!,
                name: view.Name ?? '',
                collectionType: view.CollectionType,
              });
            }}
            style={styles.libraryButton}
          />
        ))}
      </TVFocusGuideView>
    </ScrollView>
  );
};

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  content: { paddingHorizontal: spacing.xl, paddingVertical: spacing.lg },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: spacing.lg,
  },
  title: { color: colors.text, fontSize: font.title, fontWeight: 'bold' },
  sectionTitle: {
    color: colors.text,
    fontSize: font.heading,
    fontWeight: '600',
    marginBottom: spacing.sm,
  },
  libraries: { flexDirection: 'row', flexWrap: 'wrap' },
  libraryButton: { marginRight: spacing.md, marginBottom: spacing.sm, minWidth: 220 },
  dim: { color: colors.textDim, fontSize: font.body, marginBottom: spacing.md },
  error: { color: colors.danger, fontSize: font.body, marginBottom: spacing.md },
});
