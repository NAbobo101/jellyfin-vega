import React, { memo, useEffect, useRef } from 'react';
import { Animated, Image, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';

import { images } from '../assets';

type Props = {
  uri?: string;
  /** Posicao e tamanho da imagem. Os degrades acompanham. */
  style?: StyleProp<ViewStyle>;
};

/**
 * Imagem de fundo que se dissolve na tela pela esquerda e por baixo.
 *
 * Os degrades sao PNGs ja na cor do fundo (colors.background), esticados: nao
 * ha garantia de `react-native-linear-gradient` no Vega, e um PNG de poucos
 * bytes funciona em qualquer caso.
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
      <Image source={images.fadeLeft} resizeMode="stretch" style={styles.fadeLeft} />
      <Image source={images.fadeBottom} resizeMode="stretch" style={styles.fadeBottom} />
    </View>
  );
};

export const Backdrop = memo(BackdropView);

const styles = StyleSheet.create({
  frame: { position: 'absolute', overflow: 'hidden' },
  fadeLeft: { position: 'absolute', left: 0, top: 0, bottom: 0, width: '65%' },
  fadeBottom: { position: 'absolute', left: 0, right: 0, bottom: 0, height: '55%' },
});
