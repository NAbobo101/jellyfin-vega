import React, { memo, useMemo, useState } from 'react';
import { PixelRatio, View, type LayoutChangeEvent, type StyleProp, type ViewStyle } from 'react-native';

type Props = {
  /** Lado opaco do degrade. 'left': opaco a esquerda, some para a direita. */
  edge: 'left' | 'bottom' | 'top';
  /** Cor em hex (#rrggbb). */
  color: string;
  /** Opacidade no lado opaco. */
  strength?: number;
  /** Faixas. Mais faixas, degraus menores. */
  steps?: number;
  style?: StyleProp<ViewStyle>;
};

const rgb = (hex: string) => {
  const n = parseInt(hex.replace('#', ''), 16);
  return `${(n >> 16) & 255},${(n >> 8) & 255},${n & 255}`;
};

/** Arredonda para o pixel FISICO (o Vega desenha em 2x). */
const snap = (dp: number) => {
  const ratio = PixelRatio.get();
  return Math.round(dp * ratio) / ratio;
};

/**
 * Degrade feito de faixas de cor solida com alfa, lado a lado.
 *
 * Tres tentativas, todas medidas na TV (25/10/2026):
 *  1. PNG de degrade esticado: carregava no simulador e NAO aparecia no Vega.
 *  2. Faixas com `flex: 1`: apareciam, mas com larguras fracionarias sobravam
 *     frestas de subpixel e a imagem vazava em linhas finas e claras.
 *  3. Camadas sobrepostas: sem frestas, mas com dezenas de camadas translucidas
 *     umas sobre as outras - sobredesenho caro para a GPU do Stick.
 * Aqui: faixas lado a lado com as bordas alinhadas ao pixel fisico (medidas pelo
 * onLayout). Cada pixel fica sob uma unica faixa e nenhuma fresta sobra.
 */
const FadeView = ({ edge, color, strength = 1, steps = 40, style }: Props) => {
  const [length, setLength] = useState(0);

  const onLayout = (e: LayoutChangeEvent) => {
    const { width, height } = e.nativeEvent.layout;
    setLength(edge === 'left' ? width : height);
  };

  const bands = useMemo(() => {
    if (!length) return [];
    const c = rgb(color);
    const out: { start: number; size: number; color: string }[] = [];
    for (let k = 0; k < steps; k++) {
      const start = snap((k * length) / steps);
      const end = snap(((k + 1) * length) / steps);
      if (end <= start) continue;
      // k = 0 junto a borda opaca; amostra no meio da faixa, curva smoothstep.
      const t = (k + 0.5) / steps;
      const alpha = strength * (1 - t * t * (3 - 2 * t));
      out.push({ start, size: end - start, color: `rgba(${c},${alpha.toFixed(3)})` });
    }
    return out;
  }, [length, color, strength, steps]);

  return (
    <View pointerEvents="none" onLayout={onLayout} style={[{ position: 'absolute' }, style]}>
      {bands.map(({ start, size, color: backgroundColor }, k) => (
        <View
          key={k}
          style={[
            { position: 'absolute', backgroundColor },
            edge === 'left'
              ? { left: start, width: size, top: 0, bottom: 0 }
              : edge === 'top'
                ? { top: start, height: size, left: 0, right: 0 }
                : { bottom: start, height: size, left: 0, right: 0 },
          ]}
        />
      ))}
    </View>
  );
};

export const Fade = memo(FadeView);
