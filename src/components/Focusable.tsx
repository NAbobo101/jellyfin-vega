import React, { useCallback, useContext, useRef } from 'react';
import {
  Animated,
  Image,
  Pressable,
  StyleSheet,
  Text,
  type StyleProp,
  type View,
  type ViewStyle,
} from 'react-native';

import { icons, type IconName } from '../assets';
import { FocusScope, noteFocus } from '../hooks/useFocusMemory';
import { useFocusScale } from '../hooks/useFocusScale';
import { colors, font, radius, spacing } from '../theme';

type Props = {
  label: string;
  onPress: () => void;
  icon?: IconName;
  hasTVPreferredFocus?: boolean;
  /** Avisa o pai. Usado pela lista de legendas para rolar acompanhando o foco. */
  onFocus?: () => void;
  disabled?: boolean;
  /**
   * primary: acao principal (Assistir), preenchida no acento.
   * secondary: botao comum, vidro translucido - aparece sobre qualquer backdrop.
   * ghost: so texto; para acoes discretas e itens de lista.
   * tab: aba (temporadas); `selected` desenha o sublinhado.
   * outline: escuro translucido com borda branca e texto em negrito; sobre o
   * video (botao de pular trecho).
   */
  variant?: 'primary' | 'secondary' | 'ghost' | 'tab' | 'outline';
  /** Quanto cresce com o foco. Padrao 1.05. */
  focusScale?: number;
  /** Na aba, o sublinhado; no botao `compact`, o icone no acento (estado ligado). */
  selected?: boolean;
  /**
   * So o icone, redondo; o rotulo aparece quando o botao ganha o foco. Para as
   * acoes secundarias dos Detalhes (assistido, favorito), que nao cabem por
   * extenso na largura da coluna ao lado da capa.
   */
  compact?: boolean;
  /** Margens e posicao do botao. */
  style?: StyleProp<ViewStyle>;
  /** Caixa interna (a que muda de cor e cresce): alinhamento, largura minima. */
  contentStyle?: StyleProp<ViewStyle>;
  testID?: string;
  /**
   * Recebe o Pressable, para quem precisa devolver o foco a este botao com
   * FocusManager.focus - ex.: ao fechar um menu que ele abriu.
   */
  nativeRef?: React.MutableRefObject<View | null>;
};

/**
 * Botao focavel. No Vega nao existe componente "focavel" pronto: um Pressable com
 * onFocus/onBlur e o padrao usado pelos proprios samples da Amazon.
 *
 * Focado, qualquer variante vira branco com texto escuro e cresce um pouco: e o
 * mesmo sinal em todas as telas, e e legivel sobre qualquer imagem.
 */
export const Focusable = ({
  label,
  onPress,
  icon,
  hasTVPreferredFocus,
  onFocus,
  disabled,
  variant = 'secondary',
  focusScale = 1.05,
  selected,
  compact,
  style,
  contentStyle,
  testID,
  nativeRef,
}: Props) => {
  const pressRef = useRef<View>(null);
  const scope = useContext(FocusScope);
  const notify = useCallback(() => {
    noteFocus(scope, pressRef.current);
    onFocus?.();
  }, [scope, onFocus]);
  const { focused, scale, handleFocus, handleBlur } = useFocusScale(notify, focusScale);
  const textColor = focused ? colors.onFocus : disabled ? colors.textFaint : colors.text;
  const iconColor = compact && selected && !focused ? colors.accent : textColor;
  const iconOnly = compact && !focused && Boolean(icon);

  return (
    <Pressable
      ref={node => {
        pressRef.current = node;
        if (nativeRef) nativeRef.current = node;
      }}
      testID={testID}
      role="button"
      disabled={disabled}
      onPress={onPress}
      onFocus={handleFocus}
      onBlur={handleBlur}
      hasTVPreferredFocus={hasTVPreferredFocus}
      style={style}>
      <Animated.View
        style={[
          styles.base,
          styles[variant],
          focused && styles.focused,
          focused && variant === 'outline' && styles.outlineFocused,
          disabled && styles.disabled,
          iconOnly && styles.iconOnly,
          contentStyle,
          { transform: [{ scale }] },
        ]}>
        {icon ? (
          <Image
            source={icons[icon]}
            style={[styles.icon, iconOnly && styles.iconAlone, { tintColor: iconColor }]}
          />
        ) : null}
        {iconOnly ? null : (
          <Text
            numberOfLines={1}
            style={[
              styles.label,
              variant === 'ghost' && styles.labelGhost,
              variant === 'outline' && styles.labelOutline,
              variant === 'tab' && !selected && !focused && styles.labelTabIdle,
              { color: variant === 'tab' && !selected && !focused ? colors.textDim : textColor },
            ]}>
            {label}
          </Text>
        )}
        {variant === 'tab' && selected && !focused ? <Animated.View style={styles.tabMark} /> : null}
      </Animated.View>
    </Pressable>
  );
};

const styles = StyleSheet.create({
  base: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.lg,
    borderRadius: radius.button,
  },
  primary: { backgroundColor: colors.accent },
  secondary: { backgroundColor: colors.glass },
  ghost: { backgroundColor: 'transparent', paddingHorizontal: spacing.md },
  tab: { backgroundColor: 'transparent', paddingHorizontal: spacing.md, paddingBottom: spacing.sm + 2 },
  // Borda num View, nunca no Text: Text com borderWidth + padding vira caixa alta no Vega.
  outline: {
    backgroundColor: 'rgba(20,20,20,0.6)',
    borderWidth: 2,
    borderColor: 'rgba(255,255,255,0.85)',
    borderRadius: 5,
    paddingVertical: spacing.sm + 1,
    paddingHorizontal: spacing.lg - 2,
  },
  focused: { backgroundColor: colors.focus },
  outlineFocused: { borderColor: colors.focus },
  disabled: { opacity: 0.45 },
  icon: { width: 18, height: 18, marginRight: spacing.sm, marginLeft: -spacing.xs },
  // Mesma altura do botao com texto: so a largura encolhe.
  iconOnly: { paddingHorizontal: spacing.sm + 2 },
  iconAlone: { marginRight: 0, marginLeft: 0 },
  label: { fontSize: font.body, fontWeight: '600' },
  labelGhost: { fontWeight: '500' },
  labelOutline: { fontSize: font.heading, fontWeight: '700' },
  labelTabIdle: { fontWeight: '500' },
  tabMark: {
    position: 'absolute',
    left: spacing.md,
    right: spacing.md,
    bottom: 3,
    height: 3,
    borderRadius: 2,
    backgroundColor: colors.accent,
  },
});
