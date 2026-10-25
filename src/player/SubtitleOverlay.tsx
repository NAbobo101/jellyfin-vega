import React, { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { useSubtitleAppearance, type SubtitleAppearance } from '../store/subtitleAppearance';
import { cueAt, type Cue } from './subtitles';
import { subscribeTime } from './timeBus';

/**
 * Desenha a legenda por cima do video.
 *
 * Assina o tempo direto do barramento em vez de receber por prop de proposito:
 * o `timeupdate` do nativo chega ~4x por segundo, e passar isso pelo estado da
 * tela do player re-renderizava a arvore inteira nessa frequencia (da para ver
 * no log do aparelho: `render KeplerCaptionsView` 4x/s). Aqui so este componente
 * escuta, e mesmo assim so re-renderiza quando a CUE MUDA - o que acontece a
 * cada poucos segundos, nao 4x por segundo.
 */
/**
 * `delay`: sincronia ajustada pelo usuario, em segundos. Positivo = legenda mais
 * TARDE (a cue que comeca em s aparece em s + delay). Arquivos de legenda de
 * outra edicao do filme chegam adiantados ou atrasados, e so quem assiste sabe
 * quanto.
 */
export const SubtitleOverlay = ({ cues, delay = 0 }: { cues: Cue[]; delay?: number }) => {
  const [text, setText] = useState<string | null>(null);
  const look = useSubtitleAppearance();

  useEffect(() => {
    if (cues.length === 0) {
      setText(null);
      return;
    }
    let atual: string | null = null;
    return subscribeTime(seconds => {
      const proximo = cueAt(cues, seconds - delay)?.text ?? null;
      if (proximo !== atual) {
        atual = proximo;
        setText(proximo);
      }
    });
  }, [cues, delay]);

  if (!text) return null;

  return <SubtitleText text={text} look={look} />;
};

/**
 * O texto da legenda com a aparencia escolhida. Usado pelo player (escala 1) e
 * pela previa de Configuracoes (escala da miniatura): o mesmo componente nos dois
 * lugares garante que a previa mostre exatamente o que o filme vai mostrar.
 *
 * `scale`: tudo - fonte, margens, posicao - encolhe junto, para a miniatura ser
 * a tela da TV em proporcao.
 */
export const SubtitleText = ({
  text,
  look,
  scale = 1,
}: {
  text: string;
  look: SubtitleAppearance;
  scale?: number;
}) => (
  <View
    style={[styles.area, { bottom: look.bottom * scale, paddingHorizontal: 80 * scale }]}
    pointerEvents="none"
  >
    <Text
      style={[
        styles.text,
        {
          color: look.color,
          fontSize: look.size * scale,
          lineHeight: Math.round(look.size * 1.33) * scale,
          fontWeight: look.bold ? 'bold' : 'normal',
          backgroundColor: look.background > 0 ? `rgba(0,0,0,${look.background})` : 'transparent',
          paddingHorizontal: Math.round(look.size * 0.5) * scale,
          paddingVertical: 4 * scale,
          borderRadius: 4 * scale,
        },
        look.shadow && {
          textShadowColor: 'rgba(0,0,0,0.95)',
          textShadowOffset: { width: 2 * scale, height: 2 * scale },
          textShadowRadius: 4 * scale,
        },
      ]}
    >
      {text}
    </Text>
  </View>
);

const styles = StyleSheet.create({
  // Ancorada embaixo, acima de onde os controles aparecem.
  area: {
    position: 'absolute',
    left: 0,
    right: 0,
    alignItems: 'center',
    zIndex: 3,
  },
  // Cor, tamanho, fundo e sombra vem da aparencia escolhida em Configuracoes.
  text: {
    textAlign: 'center',
    overflow: 'hidden',
  },
});
