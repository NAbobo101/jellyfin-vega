import {
  HTMLMediaElement as VegaHTMLMediaElement,
  HTMLVideoElement as VegaHTMLVideoElement,
  MediaSource as VegaMediaSource,
  SourceBufferImpl,
  TextDecoder as VegaTextDecoder,
} from '@amazon-devices/react-native-w3cmedia';

import { say } from '../debug/log';

// Ambiente minimo que o hls.js espera encontrar.
//
// O hls.js foi escrito para o navegador e procura tudo em `self`. No Vega nao ha
// `self`, `MediaSource` global nem `navigator.userAgent`. O sample da Amazon
// resolve isso com 6 polyfills que vem no tarball do Shaka (proprietario e
// pesado); para o hls.js basta o punhado abaixo.
//
// O que NAO precisa de shim, ja verificado por sonda no aparelho:
//   - URL.createObjectURL / revokeObjectURL existem (nosso polyfill preserva)
//   - fetch existe (o loader do hls.js sera o FetchLoader)
//
// O aparelho nao tem Web Workers nem ReadableStream - por isso a config do
// player desliga worker e modo progressive.

let installed = false;

export const installHlsShim = () => {
  if (installed) return;
  const g = globalThis as any;

  // hls.js le tudo de `self`.
  if (typeof g.self === 'undefined') g.self = g;

  // getMediaSource() do hls.js procura self.MediaSource / self.ManagedMediaSource.
  if (!g.MediaSource) g.MediaSource = VegaMediaSource;
  if (!g.self.MediaSource) g.self.MediaSource = VegaMediaSource;

  // isSupported() checa SourceBuffer.prototype.changeType para o caminho de
  // troca de codec; sem isso ele so perde um recurso, mas custa nada declarar.
  if (!g.SourceBuffer && SourceBufferImpl) {
    g.SourceBuffer = SourceBufferImpl;
    g.self.SourceBuffer = SourceBufferImpl;
  }

  if (typeof g.TextDecoder === 'undefined' && VegaTextDecoder) {
    g.TextDecoder = VegaTextDecoder;
    g.self.TextDecoder = VegaTextDecoder;
  }

  // O hls.js faz `instanceof HTMLVideoElement` / `HTMLMediaElement` para decidir
  // como anexar a midia. Sem isso ele lanca 'Property HTMLVideoElement doesnt exist'.
  if (!g.HTMLMediaElement && VegaHTMLMediaElement) {
    g.HTMLMediaElement = VegaHTMLMediaElement;
    g.self.HTMLMediaElement = VegaHTMLMediaElement;
  }
  if (!g.HTMLVideoElement && VegaHTMLVideoElement) {
    g.HTMLVideoElement = VegaHTMLVideoElement;
    g.self.HTMLVideoElement = VegaHTMLVideoElement;
  }

  // Base para resolver URLs relativas. No navegador seria a pagina; aqui nao ha
  // uma, e a ausencia aparecia como "Cannot read property 'href' of undefined".
  // As URLs do Jellyfin sao absolutas, entao o valor so precisa existir.
  if (!g.location) g.location = { href: 'http://localhost/', protocol: 'http:' };
  g.self.location = g.location;

  // Alguns caminhos do hls.js olham `window`.
  if (!g.window) g.window = g;
  g.self.window = g.window;

  // O hls.js tem desvios por user agent; o modelo real deste aparelho e AFTCL001.
  if (!g.navigator) g.navigator = {};
  if (!g.navigator.userAgent) g.navigator.userAgent = 'AFTCL001';
  g.self.navigator = g.navigator;

  // O React Native LANCA em clearTimeout/clearInterval com handle invalido ou ja
  // limpo; a especificacao do navegador manda ignorar em silencio. O hls.js conta
  // com o comportamento do navegador e limpa timers varias vezes - sem isto vira
  // "clearTimeout called with an invalid handle" no meio do attach.
  for (const name of ['clearTimeout', 'clearInterval'] as const) {
    const original = g[name];
    if (typeof original === 'function' && !original.__vegaTolerant) {
      const tolerant = (handle: any) => {
        try {
          if (handle !== undefined && handle !== null) original(handle);
        } catch {
          // handle ja expirado: no navegador isto e um no-op
        }
      };
      tolerant.__vegaTolerant = true;
      g[name] = tolerant;
      g.self[name] = tolerant;
    }
  }

  installed = true;
  say(
    `hlsShim: MediaSource=${typeof g.self.MediaSource} SourceBuffer=${typeof g.self.SourceBuffer} ` +
      `HTMLVideoElement=${typeof g.self.HTMLVideoElement} location=${typeof g.self.location?.href} ` +
      `ua=${g.navigator.userAgent}`,
  );
};
