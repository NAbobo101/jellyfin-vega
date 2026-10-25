// 'react-native' no simulador: o react-native-web, com tres ajustes de TV.
import React, { forwardRef, useEffect, useImperativeHandle, useRef } from 'react';
import * as RNW from 'react-native-web';

export * from 'react-native-web';

/** A tela da TV: 960 x 540 dp (o Vega desenha em escala 2x sobre 1080p). */
export const TV = { width: 960, height: 540 };

const fixedWindow = { width: TV.width, height: TV.height, scale: 2, fontScale: 1 };
export const Dimensions = {
  ...RNW.Dimensions,
  get: (_dim: string) => fixedWindow,
  addEventListener: () => ({ remove() {} }),
};
export const useWindowDimensions = () => fixedWindow;

/**
 * `hasTVPreferredFocus` nao existe na web: o elemento que pede foco inicial
 * recebe `focus()` ao montar, como a TV faria.
 */
const focusSoon = (node: any) => setTimeout(() => node?.focus?.(), 60);

export const Pressable = forwardRef<any, any>((props, ref) => {
  const inner = useRef<any>(null);
  useImperativeHandle(ref, () => inner.current);
  const { hasTVPreferredFocus, ...rest } = props;
  useEffect(() => {
    if (hasTVPreferredFocus) focusSoon(inner.current);
  }, [hasTVPreferredFocus]);
  return <RNW.Pressable ref={inner} {...rest} />;
});

export const TextInput = forwardRef<any, any>((props, ref) => {
  const inner = useRef<any>(null);
  useImperativeHandle(ref, () => inner.current);
  const { hasTVPreferredFocus, keyboardUiMode, auxOptions, showSoftInputOnFocus, ...rest } = props;
  useEffect(() => {
    if (hasTVPreferredFocus) focusSoon(inner.current);
  }, [hasTVPreferredFocus]);
  return <RNW.TextInput ref={inner} {...rest} />;
});

export default { ...RNW, Dimensions, useWindowDimensions, Pressable, TextInput };
