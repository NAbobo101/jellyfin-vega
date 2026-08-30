import React, { useCallback, useRef, useState } from 'react';
import {
  InteractionManager,
  Pressable,
  StyleSheet,
  Text,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';

import { colors, spacing } from '../theme';

type Props = {
  label: string;
  onPress: () => void;
  hasTVPreferredFocus?: boolean;
  /** Avisa o pai. Usado pela lista de legendas para rolar acompanhando o foco. */
  onFocus?: () => void;
  disabled?: boolean;
  variant?: 'primary' | 'ghost';
  style?: StyleProp<ViewStyle>;
  testID?: string;
};

/**
 * Botao focavel. No Vega nao existe componente "focavel" pronto: um Pressable com
 * onFocus/onBlur e o padrao usado pelos proprios samples da Amazon.
 *
 * O estado de foco passa pelo InteractionManager (truque do vega-tv-interfaces-sample)
 * para nao piscar quando o usuario varre o direcional rapido - importante no Stick HD.
 */
export const Focusable = ({
  label,
  onPress,
  hasTVPreferredFocus,
  onFocus,
  disabled,
  variant = 'primary',
  style,
  testID,
}: Props) => {
  const [focused, setFocused] = useState(false);
  const handle = useRef<{ cancel: () => void } | null>(null);

  const handleFocus = useCallback(() => {
    // O aviso ao pai sai na hora, fora do InteractionManager: a rolagem precisa
    // acompanhar o direcional, e nao esperar a animacao assentar.
    onFocus?.();
    handle.current = InteractionManager.runAfterInteractions(() => setFocused(true));
  }, [onFocus]);

  const handleBlur = useCallback(() => {
    handle.current?.cancel();
    setFocused(false);
  }, []);

  return (
    <Pressable
      testID={testID}
      role="button"
      disabled={disabled}
      onPress={onPress}
      onFocus={handleFocus}
      onBlur={handleBlur}
      hasTVPreferredFocus={hasTVPreferredFocus}
      style={[styles.base, styles[variant], focused && styles.focused, disabled && styles.disabled, style]}>
      <View>
        <Text style={[styles.label, focused && styles.labelFocused, disabled && styles.labelDisabled]}>
          {label}
        </Text>
      </View>
    </Pressable>
  );
};

const styles = StyleSheet.create({
  base: {
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.lg,
    borderRadius: 6,
    borderWidth: 2,
    borderColor: 'transparent',
    alignItems: 'center',
  },
  primary: { backgroundColor: colors.surface },
  ghost: { backgroundColor: 'transparent' },
  focused: { backgroundColor: colors.accent, borderColor: colors.focusRing },
  disabled: { opacity: 0.4 },
  label: { color: colors.text, fontSize: 20, fontWeight: '600' },
  labelFocused: { color: colors.onAccent },
  labelDisabled: { color: colors.textDim },
});
