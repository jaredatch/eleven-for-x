import { h } from '../core/dom.ts';
import css from './menu.shadow.css';
import { applyTheme } from './theme.ts';
import base from './ui.shadow.css';

let close: (() => void) | undefined;

export function closeMenu() {
  close?.();
}

/**
 * A small menu at the pointer, one at a time. Lives in its own shadow root on <body>, outside
 * X's React tree, and closes on a click elsewhere, Escape or a scroll. `list` lays the content
 * out as full-width rows, like X's own menus.
 */
export function openMenu(
  label: string,
  at: { x: number; y: number },
  content: readonly HTMLElement[],
  list = false,
) {
  closeMenu();
  const controller = new AbortController();
  const { signal } = controller;

  const menu = h(
    'div',
    { class: list ? 'menu list ui' : 'menu ui', role: 'dialog', 'aria-label': label },
    ...content,
  );
  applyTheme(menu);
  const style = h('style');
  style.textContent = base + css;
  const host = h('div', { id: 'eleven-menu-host' });
  host.attachShadow({ mode: 'open' }).append(style, menu);
  document.body.append(host);

  // Opens under the pointer, its right edge near it, kept inside the window.
  const { width, height } = menu.getBoundingClientRect();
  const left = Math.min(Math.max(8, at.x - width + 24), innerWidth - width - 8);
  const top = Math.min(at.y + 14, innerHeight - height - 8);
  menu.style.left = `${left}px`;
  menu.style.top = `${top}px`;

  close = () => {
    close = undefined;
    controller.abort();
    host.remove();
  };
  document.addEventListener(
    'pointerdown',
    (event) => {
      if (!event.composedPath().includes(host)) closeMenu();
    },
    { capture: true, signal },
  );
  document.addEventListener(
    'keydown',
    (event) => {
      if (event.key === 'Escape') closeMenu();
    },
    { capture: true, signal },
  );
  // The menu is fixed in place: once the post moves away from it, it means nothing.
  window.addEventListener('scroll', closeMenu, { passive: true, signal });
}
