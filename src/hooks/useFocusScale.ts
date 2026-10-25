import { useCallback, useEffect, useRef, useState } from 'react';
import { Animated, InteractionManager } from 'react-native';

import { FOCUS_ANIM_MS, FOCUS_SCALE } from '../theme';

/**
 * Estado de foco + escala animada, compartilhado por botoes e cartoes.
 *
 * O estado passa pelo InteractionManager (truque do vega-tv-interfaces-sample)
 * para nao piscar quando o usuario varre o direcional rapido - importante no
 * Stick HD. O aviso ao pai (`onFocus`) sai na hora, fora dele: rolagem e fundo
 * da Home precisam acompanhar o direcional, nao esperar a animacao assentar.
 *
 * A escala roda no driver nativo; o JS so dispara o inicio.
 */
export const useFocusScale = (onFocus?: () => void, scaleTo = FOCUS_SCALE) => {
  const [focused, setFocused] = useState(false);
  const scale = useRef(new Animated.Value(1)).current;
  const pending = useRef<{ cancel: () => void } | null>(null);

  useEffect(() => {
    Animated.timing(scale, {
      toValue: focused ? scaleTo : 1,
      duration: FOCUS_ANIM_MS,
      useNativeDriver: true,
    }).start();
  }, [focused, scale, scaleTo]);

  const handleFocus = useCallback(() => {
    onFocus?.();
    pending.current = InteractionManager.runAfterInteractions(() => setFocused(true));
  }, [onFocus]);

  const handleBlur = useCallback(() => {
    pending.current?.cancel();
    setFocused(false);
  }, []);

  return { focused, scale, handleFocus, handleBlur };
};
