import {
  CodecType,
  DlnaProfileType,
  EncodingContext,
  MediaStreamProtocol,
  ProfileConditionType,
  ProfileConditionValue,
  SubtitleDeliveryMethod,
} from '@jellyfin/sdk/lib/generated-client/models';
import type { DeviceProfile } from '@jellyfin/sdk/lib/generated-client/models';

// Perfil do Fire TV Stick HD (modelo AFTCL001, MediaTek MT8698D, 4x Cortex-A55,
// 1 GB de RAM, saida 1080p).
//
// O perfil e o que decide se o servidor entrega o arquivo original (direct play)
// ou transcodifica. Errar para mais significa pedir um stream que o aparelho nao
// decodifica; errar para menos significa transcodificar a toa.
//
// IMPORTANTE: os codecs abaixo vem de MEDICAO no proprio aparelho
// (navigator.mediaCapabilities.decodingInfo + MediaSource.getMaxSupportedResolution),
// nao da pagina de especificacoes da Amazon - que esta ERRADA para este modelo:
//
//   codec                          spec da Amazon     medido no aparelho
//   H.264                          hardware           supported, powerEfficient, max 1920x1080
//   HEVC (L3.1/L4.0/L4.1/Main10)   "Main 10 L5.1"     supported=FALSE em todos, maxRes 0x0
//   AV1                            sem "hardware"     supported, powerEfficient
//   VP9                            hardware           supported, powerEfficient
//   AC-3 / E-AC-3                  passthrough        supported
//
// Ou seja: HEVC fica FORA (o aparelho nao expoe decodificacao ao app, em nenhum
// nivel nem com fourcc hev1) e AV1 fica DENTRO. `MediaSource.isTypeSupported`
// respondeu `true` para tudo, inclusive HEVC - e tabela estatica em JS e nao
// serve para decidir isso.

// Teto quando a medicao de banda nao rodou. O servidor limita clientes de fora
// de casa a 5 Mbit/s (RemoteClientBitrateLimit) e o uso e sempre tratado como
// "fora de casa": pedir mais que isso so faz o servidor recusar ou cortar.
// O valor efetivo vem de api/bandwidth.ts, medido antes de cada reproducao.
export const MAX_STREAMING_BITRATE = 5_000_000;
const DEFAULT_MAX_STREAMING_BITRATE = MAX_STREAMING_BITRATE;
const MAX_STATIC_BITRATE = 40_000_000;

export type ProfileOptions = {
  /** Teto de bitrate em bits/s. */
  maxStreamingBitrate?: number;
  /** Passthrough de AC-3/E-AC-3 pelo HDMI. Medido como suportado neste aparelho. */
  dolbyPassthrough?: boolean;
  /** Saida multicanal. false => downmix estereo (transcode so de audio). */
  multichannel?: boolean;
  /** AV1: medido como supported && powerEfficient. Ligado por padrao. */
  av1?: boolean;
};

export const createDeviceProfile = (options: ProfileOptions = {}): DeviceProfile => {
  const maxStreamingBitrate = options.maxStreamingBitrate ?? DEFAULT_MAX_STREAMING_BITRATE;
  const maxAudioChannels = (options.multichannel ?? true) ? '6' : '2';

  // AC-3/E-AC-3 nao sao decodificados: so chegam a TV como bitstream. Se o
  // televisor nao aceitar, o resultado e silencio - a pior falha possivel.
  const audioCodecs = [
    'aac',
    'mp3',
    'mp2',
    'flac',
    'alac',
    'opus',
    'vorbis',
    'pcm',
    ...((options.dolbyPassthrough ?? true) ? ['ac3', 'eac3'] : []),
  ].join(',');

  // Sem 'hevc': medido como nao suportado. Com 'av1': medido como eficiente.
  const videoCodecs = ['h264', 'vp8', 'vp9', ...((options.av1 ?? true) ? ['av1'] : [])].join(',');

  // fMP4 ANTES de TS, de proposito: o servidor escolhe o primeiro perfil que casa,
  // e o hls.js remuxa TS em JavaScript. Na thread principal, em Hermes sem JIT e
  // em 4 nucleos A55, isso e risco real. Com fMP4 ele usa o remuxer de passagem.
  const hlsBase = {
    Type: DlnaProfileType.Video,
    Context: EncodingContext.Streaming,
    Protocol: MediaStreamProtocol.Hls,
    // So h264: o transcode precisa produzir algo que o aparelho decodifique.
    VideoCodec: 'h264',
    // Sem ac3/eac3 AQUI de proposito, mesmo com o passthrough ligado.
    //
    // Passthrough de Dolby vale para o modo URL nativo, onde o demuxer do
    // aparelho entrega o bitstream direto ao decodificador de audio. Este
    // perfil e HLS: passa por MSE, pelo hls.js, e ali o audio precisa ser algo
    // que o SourceBuffer aceite. Pedir copia de ac3/eac3 fazia o servidor
    // entregar uma faixa que o pipeline nao toca - video rodando SEM AUDIO.
    //
    // E a mesma confusao de camadas do caso mkv/mov logo abaixo: o que o
    // aparelho decodifica nao e o mesmo que o MSE aceita.
    AudioCodec: 'aac',
    MaxAudioChannels: maxAudioChannels,
    CopyTimestamps: false,
    EnableSubtitlesInManifest: false,
    BreakOnNonKeyFrames: false,
  };

  return {
    Name: 'Jellyfin Vega (Fire TV Stick HD)',
    MaxStreamingBitrate: maxStreamingBitrate,
    MaxStaticBitrate: MAX_STATIC_BITRATE,
    MusicStreamingTranscodingBitrate: 320_000,

    // MEDIDO, nao documentado: o modo URL deste aparelho REJEITA mkv e mov com
    // MEDIA_ERR_SRC_NOT_SUPPORTED (code 4) - 8 tentativas, 8 falhas, nenhum
    // sucesso. A documentacao da Amazon lista MKV/MOV como suportados e o
    // `decodingInfo` responde `supported=true` para `video/x-matroska`, mas essa
    // resposta e sobre o CODEC em MSE, nao sobre o demuxer de container do modo
    // URL - sao camadas diferentes.
    //
    // Por isso a lista aqui e minima. O que nao casar transcodifica para HLS,
    // caminho comprovado. E ha fallback automatico no VideoHandler para o caso
    // de ate o mp4 falhar em algum arquivo.
    DirectPlayProfiles: [
      // SEM entrada de video. Nao e omissao: e resultado.
      //
      // Direct play aqui significa modo URL nativo (`player.src = url`), e este
      // aparelho recusa TUDO por esse caminho - 9 tentativas, 9 recusas com
      // MEDIA_ERR_SRC_NOT_SUPPORTED: mkv, mov e, no ultimo teste, ate um mp4 com
      // h264+aac, que era o caso mais favoravel possivel. Ele tambem recusa o
      // master.m3u8 pelo mesmo caminho. O MSE e a unica via que funciona.
      //
      // Anunciar mp4 so gastava uma ida ao servidor, um erro no log e um segundo
      // de espera antes do fallback, em toda reproducao. O fallback continua no
      // VideoHandler para o caso de um aparelho diferente.
      {
        Type: DlnaProfileType.Audio,
        Container: 'mp3,m4a,aac,flac,ogg,opus,wav,webm,mka',
        AudioCodec: 'mp3,aac,flac,alac,opus,vorbis,pcm',
      },
    ],

    TranscodingProfiles: [
      // TS ANTES de fMP4 - e o motivo mudou desde a primeira versao deste arquivo.
      //
      // Eu tinha posto fMP4 primeiro para o hls.js usar o remuxer de passagem em
      // vez de remuxar TS em JavaScript. Isso funciona - mas quando o init
      // segment traz audio e video juntos, o hls.js cria UM SO SourceBuffer
      // (audiovideo, codec "mp4a.40.2,avc1.640028") e repassa o fMP4 inteiro ao
      // nativo. O aparelho tocava o video e ignorava o audio: filme mudo.
      //
      // Com TS o hls.js demuxa e entrega buffers SEPARADOS de audio e video, que
      // e o caminho que o nativo aceita. O custo de CPU do remux em JS era
      // hipotese minha e nunca foi medido; ficar sem som nao e hipotese.
      //
      // E SO TS: sem perfil fMP4 de reserva. No servidor de casa, cada reinicio
      // de transcode fMP4 usa -noaccurate_seek e a legenda adianta de 0 a 10 s.
      { ...hlsBase, Container: 'ts' },
      {
        Type: DlnaProfileType.Audio,
        Context: EncodingContext.Streaming,
        Protocol: MediaStreamProtocol.Http,
        Container: 'mp3',
        AudioCodec: 'mp3',
        MaxAudioChannels: '2',
      },
    ],

    CodecProfiles: [
      // H.264: sem High 10 - o decodificador AVC e 8-bit.
      {
        Type: CodecType.Video,
        Codec: 'h264',
        Conditions: [
          {
            Condition: ProfileConditionType.EqualsAny,
            Property: ProfileConditionValue.VideoProfile,
            Value: 'high|main|baseline|constrained baseline',
            IsRequired: false,
          },
          {
            Condition: ProfileConditionType.LessThanEqual,
            Property: ProfileConditionValue.VideoBitDepth,
            Value: '8',
            IsRequired: false,
          },
        ],
      },
      // Teto de ref frames, copiado do jellyfin-androidtv. Num aparelho de 1 GB,
      // um DPB de 16 quadros de referencia em 1080p e risco concreto de memoria.
      {
        Type: CodecType.Video,
        Codec: 'h264',
        Conditions: [
          {
            Condition: ProfileConditionType.LessThanEqual,
            Property: ProfileConditionValue.RefFrames,
            Value: '4',
            IsRequired: false,
          },
        ],
        ApplyConditions: [
          {
            Condition: ProfileConditionType.GreaterThanEqual,
            Property: ProfileConditionValue.Width,
            Value: '1900',
            IsRequired: false,
          },
        ],
      },
      // Nao ha CodecProfile de HEVC porque HEVC nao entra no DirectPlay: o
      // aparelho respondeu supported=false em todos os niveis e maxRes 0x0.
      // Pelo mesmo motivo nao ha regra de Dolby Vision (DV e sempre HEVC aqui).
      // Teto de 1080p. A saida HDMI e 1080p: aceitar 4K so gastaria banda,
      // decodificador e memoria que nao temos.
      {
        Type: CodecType.Video,
        Codec: 'h264,vp8,vp9,av1',
        Conditions: [
          {
            Condition: ProfileConditionType.LessThanEqual,
            Property: ProfileConditionValue.Width,
            Value: '1920',
            IsRequired: false,
          },
          {
            Condition: ProfileConditionType.LessThanEqual,
            Property: ProfileConditionValue.Height,
            Value: '1080',
            IsRequired: false,
          },
        ],
      },
      // Nao ha desentrelacador no cliente.
      {
        Type: CodecType.Video,
        Codec: 'h264,vp8,vp9,av1',
        Conditions: [
          {
            Condition: ProfileConditionType.Equals,
            Property: ProfileConditionValue.IsInterlaced,
            Value: 'false',
            IsRequired: false,
          },
        ],
      },
      // Audio: teto de canais e sem faixa secundaria. Como e condicao de audio,
      // o servidor pode copiar o video e converter so o som (DirectStream).
      {
        Type: CodecType.VideoAudio,
        Conditions: [
          {
            Condition: ProfileConditionType.LessThanEqual,
            Property: ProfileConditionValue.AudioChannels,
            Value: maxAudioChannels,
            IsRequired: false,
          },
          {
            Condition: ProfileConditionType.Equals,
            Property: ProfileConditionValue.IsSecondaryAudio,
            Value: 'false',
            IsRequired: false,
          },
        ],
      },
    ],

    // Legendas de texto vem como arquivo externo e sao passadas ao player com
    // addTextTrack(). As de imagem nao tem caminho no cliente: o servidor queima.
    //
    // SRT vem primeiro de proposito: o WebVTT gerado por este servidor traz BOM,
    // bloco Region: e cue settings de regiao - tudo que o Vega nao suporta.
    SubtitleProfiles: [
      { Format: 'srt', Method: SubtitleDeliveryMethod.External },
      { Format: 'subrip', Method: SubtitleDeliveryMethod.External },
      { Format: 'vtt', Method: SubtitleDeliveryMethod.External },
      { Format: 'webvtt', Method: SubtitleDeliveryMethod.External },
      { Format: 'ttml', Method: SubtitleDeliveryMethod.External },
      { Format: 'mov_text', Method: SubtitleDeliveryMethod.External },
      // ASS/SSA tambem como arquivo: o app pede SEMPRE .srt (api/playback.ts) e o
      // servidor converte, sem estilos - que e o que o SubtitleOverlay desenha.
      // Queimar exigiria transcode com legenda, e num .strm do catalogo isso
      // devolve 500 ("'file' scheme is not supported").
      { Format: 'ass', Method: SubtitleDeliveryMethod.External },
      { Format: 'ssa', Method: SubtitleDeliveryMethod.External },
      // SAMI e a legenda do catalogo sob demanda (uma faixa externa por item).
      { Format: 'sami', Method: SubtitleDeliveryMethod.External },
      { Format: 'smi', Method: SubtitleDeliveryMethod.External },
      { Format: 'pgs', Method: SubtitleDeliveryMethod.Encode },
      { Format: 'pgssub', Method: SubtitleDeliveryMethod.Encode },
      { Format: 'dvdsub', Method: SubtitleDeliveryMethod.Encode },
      { Format: 'dvbsub', Method: SubtitleDeliveryMethod.Encode },
      { Format: 'vobsub', Method: SubtitleDeliveryMethod.Encode },
      { Format: 'idx', Method: SubtitleDeliveryMethod.Encode },
    ],
  };
};
