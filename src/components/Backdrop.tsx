import React, { memo, useEffect, useRef } from 'react';
import { Animated, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';

import { Fade } from './Fade';
import { colors } from '../theme';

type Props = {
  uri?: string;
  /** Posicao e tamanho da imagem. Os degrades acompanham. */
  style?: StyleProp<ViewStyle>;
};

/**
 * Imagem de fundo que se dissolve na tela pela esquerda e por baixo (ver Fade:
 * os degrades sao faixas de cor, nao PNG).
 *
 * A imagem nova entra com fade de opacidade no driver nativo. Sem isso a troca
 * do destaque da Home "pisca".
 */
const BackdropView = ({ uri, style }: Props) => {
  const opacity = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    opacity.setValue(0);
  }, [uri, opacity]);

  const onLoad = () =>
    Animated.timing(opacity, { toValue: 1, duration: 260, useNativeDriver: true }).start();

  return (
    <View style={[styles.frame, style]} pointerEvents="none">
      {uri ? (
        <Animated.Image
          key={uri}
          source={{ uri }}
          onLoad={onLoad}
          resizeMode="cover"
          style={[StyleSheet.absoluteFill, { opacity }]}
        />
      ) : null}
      <Fade edge="left" color={colors.background} style={styles.fadeLeft} />
      <Fade edge="bottom" color={colors.background} style={styles.fadeBottom} />
    </View>
  );
};

export const Backdrop = memo(BackdropView);

const styles = StyleSheet.create({
  frame: { position: 'absolute', overflow: 'hidden' },
  fadeLeft: { left: 0, top: 0, bottom: 0, width: '65%' },
  fadeBottom: { left: 0, right: 0, bottom: 0, height: '55%' },
});
