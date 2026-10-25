// Simulador do app no navegador: a mesma arvore React do Fire TV, renderizada
// pelo react-native-web numa "tela" de 960 x 540 dp ampliada para caber na janela.
//
// Teclado = controle remoto:
//   setas: direcional (navegacao espacial)   Enter: OK
//   Esc / Backspace: Voltar                  Espaco: play/pause   f / r: avancar / retroceder
import React from 'react';
import { createRoot } from 'react-dom/client';

import { App } from '../src/App';
import { installDpad } from './dpad';
import { dispatchBack } from './shims/kepler';

installDpad(document.getElementById('tv')!);

const TV = { width: 960, height: 540 };

const fit = () => {
  const scale = Math.min(window.innerWidth / TV.width, window.innerHeight / TV.height);
  document.documentElement.style.setProperty('--tv-zoom', String(scale));
};
window.addEventListener('resize', fit);
fit();

// Voltar: Esc/Backspace vao para o handler do app (o mesmo do KeplerBackHandler).
// Backspace dentro de um campo de texto continua apagando.
window.addEventListener('keydown', e => {
  const typing = (e.target as HTMLElement)?.tagName === 'INPUT';
  if (e.key === 'Escape' || (e.key === 'Backspace' && !typing)) {
    e.preventDefault();
    dispatchBack();
  }
});

// Enter num Pressable: o react-native-web so dispara onPress no keyup em alguns
// casos; garantir o clique no keydown, como o OK do controle.
window.addEventListener('keydown', e => {
  const el = e.target as HTMLElement;
  if (e.key === 'Enter' && el?.getAttribute?.('role') === 'button') {
    e.preventDefault();
    el.click();
  }
});

// A TV rola sozinha ate o elemento focado (ScrollView/FlatList nativos). O
// navegador so faz isso com Tab; com as setas do polyfill, nao. Emular - mas
// DEPOIS de o app ter tido a chance de rolar por conta propria (o encaixe de
// linhas da Home anima por ~300 ms), e so se o elemento ainda estiver fora.
window.addEventListener('focusin', e => {
  const el = e.target as HTMLElement;
  setTimeout(() => {
    if (document.activeElement !== el) return;
    const r = el.getBoundingClientRect();
    const tv = document.getElementById('tv')!.getBoundingClientRect();
    const outside = r.top < tv.top || r.bottom > tv.bottom || r.left < tv.left || r.right > tv.right;
    if (outside) el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, 450);
});

createRoot(document.getElementById('tv')!).render(<App />);
