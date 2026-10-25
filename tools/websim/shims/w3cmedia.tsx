// '@amazon-devices/react-native-w3cmedia' no simulador: o VideoPlayer do Vega
// segue a API W3C de HTMLVideoElement, entao aqui ele E um <video> do navegador,
// com os poucos metodos proprios do Vega acrescentados. Com isso o hls.js roda
// sobre o MSE do Chrome e o Player do app toca de verdade.
import React, { useEffect, useMemo } from 'react';
import { View } from 'react-native';

let surfaceSeq = 0;

export class VideoPlayer {
  constructor() {
    const v = document.createElement('video') as any;
    v.style.cssText =
      'position:absolute;left:0;top:0;width:100%;height:100%;background:#000;object-fit:contain';
    v.initialize = async () => {};
    v.setSurfaceHandle = (handle: string) => {
      document.querySelector(`[data-surface="${handle}"]`)?.appendChild(v);
    };
    v.clearSurfaceHandle = () => v.remove();
    v.clearCaptionViewHandle = () => {};
    v.deinitializeSync = () => {
      try {
        v.pause();
        v.removeAttribute('src');
        v.load();
      } catch {
        // ja estava solto
      }
      v.remove();
      return 0;
    };
    v.defaultSeekIntervalInSec = 10;
    return v;
  }
}

export const KeplerVideoSurfaceView = ({ style, onSurfaceViewCreated, onSurfaceViewDestroyed }: any) => {
  const id = useMemo(() => `surface-${surfaceSeq++}`, []);
  useEffect(() => {
    const t = setTimeout(() => onSurfaceViewCreated?.(id), 50);
    return () => {
      clearTimeout(t);
      onSurfaceViewDestroyed?.(id);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return <View style={style} dataSet={{ surface: id }} />;
};

export const HTMLMediaElement = window.HTMLMediaElement;
export const HTMLVideoElement = window.HTMLVideoElement;
export const MediaSource = window.MediaSource;
export const SourceBufferImpl = (window as any).SourceBuffer;
export const TextDecoder = window.TextDecoder;
