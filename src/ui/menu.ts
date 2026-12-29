import { h } from '../core/dom.ts';
import css from './menu.shadow.css';
import { applyTheme } from './theme.ts';
import base from './ui.shadow.css';

export interface MenuOptions {
  /** Lay the content out as full-width rows, like X's own menus. */
  list?: boolean;
  /** Focus the first interactive control when opened (for keyboard activation). */
  focus?: boolean;
  /** Where to return focus when the menu closes while focus is still inside it. */
  returnFocusTo?: HTMLElement | null;
  /** Called once when this menu closes. */
  onClose?: () => void;
}

const FOCUSABLE =
  'button:not(:disabled), a[href], input:not(:disabled), select:not(:disabled), [tabindex]:not([tabindex="-1"])';

/** How long after opening a menu of X's may still hand focus back to its button. */
const HANDBACK_MS = 500;

const canFocus = (el: HTMLElement | null | undefined): el is HTMLElement =>
  Boolean(
    el?.isConnected &&
      !el.closest('[data-eleven-hidden], [data-eleven-collapsed]:not([data-eleven-open])'),
  );

let close: ((restoreFocus?: boolean) => void) | undefined;

export function closeMenu() {
  close?.(true);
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
  options: boolean | MenuOptions = false,
) {
  close?.(false);
  const opts: MenuOptions = typeof options === 'boolean' ? { list: options } : options;
  const controller = new AbortController();
  const { signal } = controller;

  const menu = h(
    'div',
    {
      class: opts.list ? 'menu list ui' : 'menu ui',
      role: 'dialog',
      'aria-label': label,
      tabindex: -1,
    },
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

  if (opts.focus) {
    const first = menu.querySelector<HTMLElement>(FOCUSABLE) ?? menu;
    first.focus();
    // A menu of X's that this one was opened from hands focus back to its own button a moment
    // after it closes (27ms when measured), which is after this menu took it. Take it back for as
    // long as that can be, and only from that button: focus the reader moves stays where they put it.
    const opener = opts.returnFocusTo;
    if (opener) {
      const until = performance.now() + HANDBACK_MS;
      document.addEventListener(
        'focusin',
        (event) => {
          if (event.target === opener && performance.now() < until) first.focus();
        },
        { capture: true, signal },
      );
    }
  }

  const hasFocus = () => document.activeElement === host || host.contains(document.activeElement);

  close = (restoreFocus = true) => {
    const hadFocus = hasFocus();
    close = undefined;
    controller.abort();
    host.remove();
    opts.onClose?.();
    if (restoreFocus && hadFocus && canFocus(opts.returnFocusTo)) opts.returnFocusTo.focus();
  };

  // Keys pressed inside the menu must not reach X's one-key shortcuts (same as settings/view.ts).
  for (const type of ['keydown', 'keypress', 'keyup'] as const) {
    host.addEventListener(type, (event) => event.stopPropagation(), { signal });
  }
  document.addEventListener(
    'pointerdown',
    (event) => {
      // An outside click keeps focus where the reader clicked.
      if (!event.composedPath().includes(host)) close?.(false);
    },
    { capture: true, signal },
  );
  document.addEventListener(
    'keydown',
    (event) => {
      if (event.key !== 'Escape') return;
      // Only consume Escape when focus is inside Eleven's menu; otherwise close and let whatever
      // holds focus (e.g. a text field) handle it too.
      if (hasFocus()) {
        event.preventDefault();
        event.stopPropagation();
      }
      closeMenu();
    },
    { capture: true, signal },
  );
  // The menu is fixed in place: once the post moves away from it, it means nothing.
  window.addEventListener('scroll', () => closeMenu(), { passive: true, signal });
}
