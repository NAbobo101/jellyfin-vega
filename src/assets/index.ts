// Imagens do app, geradas a partir de SVG por tools/render-assets.
// Icones vem brancos e quem usa pinta com `tintColor`. Degrades NAO sao imagem:
// ver components/Fade.tsx.

export const images = {
  logo: require('./logo.png'),
  logoMark: require('./logo-mark.png'),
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
  settings: require('./icons/settings.png'),
  chevronLeft: require('./icons/chevronLeft.png'),
  chevronRight: require('./icons/chevronRight.png'),
  fullscreen: require('./icons/fullscreen.png'),
  search: require('./icons/search.png'),
  sort: require('./icons/sort.png'),
  filter: require('./icons/filter.png'),
  tag: require('./icons/tag.png'),
  close: require('./icons/close.png'),
  favorite: require('./icons/favorite.png'),
  favoriteBorder: require('./icons/favoriteBorder.png'),
  audio: require('./icons/audio.png'),
};

export type IconName = keyof typeof icons;
