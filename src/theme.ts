// Identidade do Jellyfin: fundo quase preto, azul como acento, roxo como segundo
// tom (os dois do degrade do logotipo).
//
// Todas as medidas sao em dp. A tela reporta 960 dp de largura (o Vega desenha
// em escala 2x sobre 1080p), entao 14 dp de texto sao 28 px reais - o minimo
// confortavel a 3 m de distancia.

export const colors = {
  background: '#101010',
  surface: '#1c1c1c',
  surfaceAlt: '#2a2a2a',
  /** Botao em repouso sobre imagem: precisa aparecer em cima de qualquer backdrop. */
  glass: 'rgba(255,255,255,0.14)',
  text: '#f2f2f2',
  textDim: '#a3a3a3',
  textFaint: '#6e6e6e',
  accent: '#00a4dc',
  accentAlt: '#aa5cc3',
  /** Foco: o elemento focado fica branco. E o padrao das TVs e funciona sobre qualquer imagem. */
  focus: '#ffffff',
  onFocus: '#101010',
  danger: '#e05252',
  ok: '#4caf50',
  scrim: 'rgba(0,0,0,0.6)',
};

export const spacing = {
  xs: 4,
  sm: 8,
  md: 14,
  lg: 22,
  xl: 32,
};

export const font = {
  display: 30,
  title: 22,
  heading: 16,
  body: 14,
  small: 12,
  tiny: 10,
};

export const radius = {
  card: 6,
  button: 6,
  pill: 999,
};

/** Quanto o elemento focado cresce. Mais que isso e os vizinhos ficam cobertos. */
export const FOCUS_SCALE = 1.07;
export const FOCUS_ANIM_MS = 110;
