import React, { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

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

  return (
    <View style={styles.area} pointerEvents="none">
      <Text style={styles.text}>{text}</Text>
    </View>
  );
};

const styles = StyleSheet.create({
  // Ancorada embaixo, acima de onde os controles aparecem.
  area: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 90,
    alignItems: 'center',
    paddingHorizontal: 80,
    zIndex: 3,
  },
  text: {
    color: '#ffffff',
    fontSize: 30,
    lineHeight: 40,
    textAlign: 'center',
    // Sem sombra o texto claro some em cena clara; o Vega nao expoe contorno.
    backgroundColor: 'rgba(0, 0, 0, 0.6)',
    paddingHorizontal: 16,
    paddingVertical: 4,
    overflow: 'hidden',
    borderRadius: 4,
  },
});
