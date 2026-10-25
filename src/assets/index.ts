// Imagens do app, geradas a partir de SVG por tools/render-assets.
// Icones vem brancos e quem usa pinta com `tintColor`. Degrades ja vem na cor
// certa (o fundo da tela, ou preto no player) e sao so esticados com
// resizeMode="stretch".

export const images = {
  logo: require('./logo.png'),
  logoMark: require('./logo-mark.png'),
  /** Fundo da tela: transparente em cima, opaco embaixo. */
  fadeBottom: require('./fade-bottom.png'),
  /** Fundo da tela: opaco a esquerda, transparente a direita. */
  fadeLeft: require('./fade-left.png'),
  /** Fundo da tela: quase opaco em cima, transparente embaixo. */
  fadeTop: require('./fade-top.png'),
  /** Preto: transparente em cima, quase opaco embaixo. Rodape do player. */
  fadePlayer: require('./fade-player.png'),
};

export const icons = {
  play: require('./icons/play.png'),
  pause: require('./icons/pause.png'),
  replay: require('./icons/replay.png'),
  check: require('./icons/check.png'),
  subtitles: require('./icons/subtitles.png'),
  logout: require('./icons/logout.png'),
  forward: require('./icons/forward.png'),
  rewind: require('./icons/rewind.png'),
  back: require('./icons/back.png'),
  server: require('./icons/server.png'),
  person: require('./icons/person.png'),
  tv: require('./icons/tv.png'),
};

export type IconName = keyof typeof icons;
