import { getApi } from './client';
import { MAX_STREAMING_BITRATE } from './deviceProfile';
import { say } from '../debug/log';

// Bitrate pedido ao servidor, medido pela banda disponivel - o mesmo que o
// jellyfin-web faz com /Playback/BitrateTest.
//
// O uso e sempre tratado como "fora de casa" (decisao do usuario): o teto e
// 5 Mbit/s, o limite que o servidor aplica a clientes remotos. Abaixo disso, o
// pedido acompanha a banda medida, com folga para o audio e para oscilacao.

const TEST_BYTES = 1_000_000;
const TEST_TIMEOUT_MS = 20_000;
/** Fracao da banda medida que vira bitrate de video. */
const HEADROOM = 0.7;
const MIN_BITRATE = 1_500_000;
/** Quando a medicao falha: conservador, para nao pedir mais do que passa. */
const FALLBACK_BITRATE = 3_000_000;
/** Banda de casa nao muda de um minuto para o outro; nao medir a cada play. */
const CACHE_MS = 5 * 60 * 1000;

let cached: { bitrate: number; at: number } | null = null;

export const maxStreamingBitrate = async (): Promise<number> => {
  if (cached && Date.now() - cached.at < CACHE_MS) return cached.bitrate;

  const api = getApi();
  const t0 = Date.now();
  try {
    const { data } = await api.axiosInstance.get(`${api.basePath}/Playback/BitrateTest`, {
      params: { size: TEST_BYTES },
      responseType: 'arraybuffer',
      timeout: TEST_TIMEOUT_MS,
    });
    const seconds = Math.max((Date.now() - t0) / 1000, 0.05);
    const bytes = (data as ArrayBuffer)?.byteLength ?? TEST_BYTES;
    const measured = (bytes * 8) / seconds;
    const bitrate = Math.round(
      Math.min(MAX_STREAMING_BITRATE, Math.max(MIN_BITRATE, measured * HEADROOM)),
    );
    say(
      `banda: ${(measured / 1e6).toFixed(1)} Mbit/s medidos em ${seconds.toFixed(1)} s -> ` +
        `pedindo ${(bitrate / 1e6).toFixed(1)} Mbit/s`,
    );
    cached = { bitrate, at: Date.now() };
    return bitrate;
  } catch (err: any) {
    say(`banda: medicao falhou (${err?.message ?? err}), usando ${FALLBACK_BITRATE / 1e6} Mbit/s`);
    return FALLBACK_BITRATE;
  }
};
