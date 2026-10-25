// src/player/hlsShim.ts no simulador: o navegador ja e o ambiente que o hls.js
// espera. O shim de verdade recria `self`, `window`, `location` etc. para o Vega,
// e no navegador isso sobrescreve globais e chega a recarregar a pagina.
export const installHlsShim = () => {};
