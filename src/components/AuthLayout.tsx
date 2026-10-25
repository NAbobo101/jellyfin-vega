import React, { type ReactNode } from 'react';
import { Image, ScrollView, StyleSheet, Text, View } from 'react-native';

import { images } from '../assets';
import { colors, font, radius, spacing } from '../theme';

type Props = {
  title: string;
  subtitle?: string | null;
  children: ReactNode;
};

/**
 * Moldura das telas antes do login (servidor e entrada): logotipo em cima e um
 * cartao centralizado. A marca grande e apagada ao fundo da identidade sem
 * custar imagem baixada.
 */
export const AuthLayout = ({ title, subtitle, children }: Props) => (
  <View style={styles.screen}>
    <Image source={images.logoMark} style={styles.watermark} resizeMode="contain" />
    <ScrollView contentContainerStyle={styles.content}>
      <Image source={images.logo} style={styles.logo} resizeMode="contain" />
      <View style={styles.card}>
        <Text style={styles.title}>{title}</Text>
        {subtitle ? <Text style={styles.subtitle}>{subtitle}</Text> : null}
        {children}
      </View>
    </ScrollView>
  </View>
);

export const authStyles = StyleSheet.create({
  input: {
    backgroundColor: colors.background,
    color: colors.text,
    fontSize: font.body + 2,
    paddingVertical: spacing.sm + 2,
    paddingHorizontal: spacing.md,
    borderRadius: radius.button,
    borderWidth: 1,
    borderColor: colors.surfaceAlt,
    marginBottom: spacing.md,
  },
  row: { flexDirection: 'row', alignItems: 'center', marginTop: spacing.xs },
  spaced: { marginLeft: spacing.md },
  hint: { color: colors.textDim, fontSize: font.small, lineHeight: 18 },
  ok: { color: colors.ok, fontSize: font.small, marginTop: spacing.md },
  error: { color: colors.danger, fontSize: font.small, marginTop: spacing.md },
});

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  watermark: {
    position: 'absolute',
    right: -60,
    bottom: -70,
    width: 380,
    height: 380,
    opacity: 0.07,
  },
  content: { alignItems: 'center', paddingVertical: spacing.lg },
  logo: { width: 130, height: 37, marginBottom: spacing.md },
  card: {
    width: 500,
    backgroundColor: colors.surface,
    borderRadius: 10,
    paddingHorizontal: spacing.xl,
    paddingVertical: spacing.lg - 4,
  },
  title: { color: colors.text, fontSize: font.title, fontWeight: 'bold' },
  subtitle: { color: colors.textDim, fontSize: font.small, marginTop: 2, marginBottom: spacing.md },
});
