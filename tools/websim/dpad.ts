// Direcional do simulador, imitando o motor de foco do Vega.
//
// O polyfill de navegacao espacial do navegador so considera elementos VISIVEIS
// na tela. O Vega nao: um elemento montado mas rolado para fora continua
// alcancavel (medido no aparelho - episodios fora da janela recebem foco desde
// que o FlashList os tenha montado). Aqui a busca e por geometria pura.

type Dir = 'up' | 'down' | 'left' | 'right';

const KEYS: Record<string, Dir> = {
  ArrowUp: 'up',
  ArrowDown: 'down',
  ArrowLeft: 'left',
  ArrowRight: 'right',
};

const focusables = (root: HTMLElement) =>
  Array.from(
    root.querySelectorAll<HTMLElement>('[tabindex]:not([tabindex="-1"]), input, textarea'),
  ).filter(el => el.getClientRects().length > 0 && !(el as any).disabled);

const center = (r: DOMRect) => ({ x: r.left + r.width / 2, y: r.top + r.height / 2 });

const pick = (from: HTMLElement, dir: Dir, all: HTMLElement[]) => {
  const a = from.getBoundingClientRect();
  const ca = center(a);
  let best: HTMLElement | null = null;
  let bestScore = Infinity;

  for (const el of all) {
    if (el === from || el.contains(from) || from.contains(el)) continue;
    const b = el.getBoundingClientRect();
    const cb = center(b);
    let primary: number;
    let secondary: number;

    switch (dir) {
      case 'down':
        if (cb.y <= ca.y + 1 || b.top < a.top + 1) continue;
        primary = Math.max(0, b.top - a.bottom);
        secondary = Math.abs(cb.x - ca.x);
        break;
      case 'up':
        if (cb.y >= ca.y - 1 || b.bottom > a.bottom - 1) continue;
        primary = Math.max(0, a.top - b.bottom);
        secondary = Math.abs(cb.x - ca.x);
        break;
      case 'right':
        if (cb.x <= ca.x + 1 || b.left < a.left + 1) continue;
        primary = Math.max(0, b.left - a.right);
        // Mudar de linha andando para o lado e o que o motor de TV evita: peso alto.
        secondary = Math.abs(cb.y - ca.y) * 4;
        break;
      case 'left':
        if (cb.x >= ca.x - 1 || b.right > a.right - 1) continue;
        primary = Math.max(0, a.left - b.right);
        secondary = Math.abs(cb.y - ca.y) * 4;
        break;
    }
    const score = primary + secondary * 0.6;
    if (score < bestScore) {
      bestScore = score;
      best = el;
    }
  }
  return best;
};

export const installDpad = (root: HTMLElement) => {
  window.addEventListener(
    'keydown',
    e => {
      const dir = KEYS[e.key];
      if (!dir) return;
      const current = document.activeElement as HTMLElement | null;
      const all = focusables(root);
      if (!current || !root.contains(current)) {
        all[0]?.focus();
        e.preventDefault();
        return;
      }
      // Dentro de um campo de texto, esquerda/direita andam no texto.
      if (current.tagName === 'INPUT' && (dir === 'left' || dir === 'right')) return;
      const next = pick(current, dir, all);
      e.preventDefault();
      if (!next) return;
      // Na vertical quem rola e o app (encaixe de linhas); na horizontal, a lista.
      next.focus({ preventScroll: dir === 'up' || dir === 'down' });
      if (dir === 'left' || dir === 'right') {
        next.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      }
    },
    true,
  );
};
