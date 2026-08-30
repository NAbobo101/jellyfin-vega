import { say } from '../debug/log';

// Sonda da stack de midia do Vega.
//
// Roda uma vez no boot para responder, ANTES de escrever o player:
//   1. o turbomodule nativo @amazon-devices/react-native-w3cmedia carrega mesmo?
//   2. quais simbolos ele expoe de fato?
//   3. o URL.createObjectURL sobreviveu ao nosso polyfill? (hls.js depende dele)
//   4. o que o aparelho diz sobre os codecs?
//
// Sem isso, um erro de carregamento do modulo nativo so apareceria misturado com
// bugs de logica de player - e em Release um erro de JS e mudo.

const VIDEO_TYPES = [
  'video/mp4; codecs="avc1.640028"', // H.264 High L4.0
  'video/mp4; codecs="avc1.64001f"', // H.264 High L3.1
  // HEVC por NIVEL: a primeira sonda deu supported=false no L153 (5.1 / 4K).
  // Precisamos saber se o problema e o codec ou so o nivel.
  'video/mp4; codecs="hvc1.1.6.L93.B0"', // HEVC Main L3.1
  'video/mp4; codecs="hvc1.1.6.L120.B0"', // HEVC Main L4.0
  'video/mp4; codecs="hvc1.1.6.L123.B0"', // HEVC Main L4.1
  'video/mp4; codecs="hev1.1.6.L120.B0"', // HEVC Main L4.0, fourcc hev1
  'video/mp4; codecs="hvc1.2.4.L120.B0"', // HEVC Main 10 L4.0
  'video/mp4; codecs="hvc1"', // HEVC sem parametros
  'video/mp4; codecs="av01.0.05M.08"', // AV1 Main L5.0
  'video/mp4; codecs="av01.0.08M.08"', // AV1 Main L4.0
  'video/webm; codecs="vp9"', // VP9
  'video/mp2t; codecs="avc1.640028"', // HLS em TS
  'video/x-matroska; codecs="avc1.640028"', // MKV
];

const AUDIO_TYPES = [
  'audio/mp4; codecs="mp4a.40.2"', // AAC-LC
  'audio/mp4; codecs="ac-3"', // Dolby Digital
  'audio/mp4; codecs="ec-3"', // Dolby Digital Plus
];

export const probeMediaStack = async () => {
  say('--- sonda de midia ---');

  let media: any;
  try {
    media = require('@amazon-devices/react-native-w3cmedia');
  } catch (err: any) {
    say(`sonda: FALHA ao carregar w3cmedia: ${err?.message ?? err}`);
    return;
  }

  const wanted = [
    'VideoPlayer',
    'MediaSource',
    'KeplerVideoSurfaceView',
    'KeplerCaptionsView',
    'KeplerMediaControlHandler',
    'decodingInfo',
  ];
  const present = wanted.filter(name => typeof media[name] !== 'undefined');
  say(`sonda: exports presentes = ${present.join(', ') || '(nenhum!)'}`);

  // O hls.js anexa o MediaSource com URL.createObjectURL. Nosso polyfill de URL
  // substitui o global, entao precisa ter preservado os estaticos.
  const g = globalThis as any;
  say(
    `sonda: URL.createObjectURL=${typeof g.URL?.createObjectURL} · ` +
      `revokeObjectURL=${typeof g.URL?.revokeObjectURL}`,
  );

  // isTypeSupported e tabela estatica no JS (nao consulta hardware), mas revela
  // quais containers/codecs a camada MSE aceita sintaticamente.
  const MediaSource = media.MediaSource;
  if (MediaSource?.isTypeSupported) {
    for (const type of [...VIDEO_TYPES, ...AUDIO_TYPES]) {
      let supported = 'erro';
      try {
        supported = String(MediaSource.isTypeSupported(type));
      } catch (err: any) {
        supported = `throw: ${err?.message ?? err}`;
      }
      say(`sonda: isTypeSupported ${type} -> ${supported}`);
    }
  } else {
    say('sonda: MediaSource.isTypeSupported indisponivel');
  }

  // decodingInfo vai ao nativo e considera a TV conectada - e a resposta que vale
  // para AV1 e para passthrough de AC-3/E-AC-3.
  const decodingInfo = media.decodingInfo;
  if (typeof decodingInfo === 'function') {
    for (const contentType of VIDEO_TYPES) {
      try {
        const info = await decodingInfo({
          type: 'media-source',
          video: { contentType, width: 1920, height: 1080, bitrate: 8_000_000, framerate: 24 },
        });
        say(
          `sonda: decodingInfo ${contentType} -> supported=${info?.supported} ` +
            `smooth=${info?.smooth} powerEfficient=${info?.powerEfficient}`,
        );
      } catch (err: any) {
        say(`sonda: decodingInfo ${contentType} -> throw: ${err?.message ?? err}`);
      }
    }
    for (const contentType of AUDIO_TYPES) {
      try {
        const info = await decodingInfo({
          type: 'media-source',
          audio: { contentType, channels: '6' },
        });
        say(
          `sonda: decodingInfo ${contentType} -> supported=${info?.supported} ` +
            `powerEfficient=${info?.powerEfficient}`,
        );
      } catch (err: any) {
        say(`sonda: decodingInfo ${contentType} -> throw: ${err?.message ?? err}`);
      }
    }
  } else {
    say('sonda: decodingInfo indisponivel no pacote');
  }

  // getMaxSupportedResolution e metodo de INSTANCIA e vai ao nativo - e o
  // equivalente ao MediaCodecQuery do Android.
  try {
    const ms = new MediaSource();
    for (const type of ['video/mp4; codecs="avc1.640028"', 'video/mp4; codecs="hvc1.1.6.L120.B0"']) {
      try {
        const res = ms.getMaxSupportedResolution(type);
        say(`sonda: maxResolution ${type} -> ${res?.width}x${res?.height}`);
      } catch (err: any) {
        say(`sonda: maxResolution ${type} -> throw: ${err?.message ?? err}`);
      }
    }
  } catch (err: any) {
    say(`sonda: nao consegui instanciar MediaSource: ${err?.message ?? err}`);
  }

  // hls.js: o shim basta para ele se considerar suportado?
  try {
    const { installHlsShim } = require('./hlsShim');
    installHlsShim();
    const Hls = require('hls.js').default ?? require('hls.js');
    say(`sonda: Hls.isSupported() = ${Hls.isSupported?.()} · versao ${Hls.version}`);
  } catch (err: any) {
    say(`sonda: hls.js FALHOU: ${err?.message ?? err}`);
  }

  say('--- fim da sonda ---');
};
