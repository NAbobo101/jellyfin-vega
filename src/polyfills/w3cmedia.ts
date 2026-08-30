import { VTTCue } from '@amazon-devices/react-native-w3cmedia';

/**
 * Expoe VTTCue como global.
 *
 * A documentacao do Vega ("Implement Closed Captions and Subtitles") lista isto
 * como passo obrigatorio de inicializacao: a camada de legendas constroi as cues
 * procurando `VTTCue` no escopo global, e sem ele nao ha o que desenhar. Falha em
 * silencio - nenhum erro, nenhum log, so a tela sem legenda.
 */
export const installW3CMediaPolyfill = () => {
  const g = globalThis as any;
  if (!g.VTTCue) g.VTTCue = VTTCue;
  if (g.window && !g.window.VTTCue) g.window.VTTCue = VTTCue;
};

installW3CMediaPolyfill();
