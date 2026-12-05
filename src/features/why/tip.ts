import { h } from '../../core/dom.ts';
import { theme } from '../../ui/theme.ts';
import { sel } from '../../x/selectors.ts';
import css from './tip.shadow.css';

/** The mark's size and gap (style.css), and how far around it still counts as pointing at it. */
const MARK = 14;
const SLOP = 5;

/** Where a suggested post's mark is drawn: the end of its name row. */
function markBox(cell: HTMLElement): DOMRect | undefined {
  const row = [...cell.querySelectorAll(sel.userName)].find((el) => !el.closest('[role="link"]'));
  const box = row?.getBoundingClientRect();
  if (!box?.width) return undefined;
  return new DOMRect(box.right - MARK, box.top + (box.height - MARK) / 2, MARK, MARK);
}

/**
 * The reason behind a post's "suggested" mark, shown while the pointer is on the mark. The mark
 * is a pseudo-element, which can't be hovered by itself, so the pointer is tested against where
 * it sits. The tooltip lives in its own shadow root on <body>, outside X's React tree.
 */
export function whyTips(signal: AbortSignal) {
  let host: HTMLElement | undefined;
  let shown: HTMLElement | undefined;

  const hide = () => {
    host?.remove();
    host = shown = undefined;
  };

  const show = (cell: HTMLElement, label: string, mark: DOMRect) => {
    hide();
    const tip = h('div', { class: 'tip', role: 'tooltip' }, label);
    tip.style.colorScheme = theme()['color-scheme'] ?? 'light';
    const style = h('style');
    style.textContent = css;
    host = h('div', { id: 'eleven-why-host' });
    host.attachShadow({ mode: 'open' }).append(style, tip);
    document.body.append(host);
    shown = cell;

    // Centered under the mark, as X's tooltips sit under their buttons, kept inside the window.
    const { width } = tip.getBoundingClientRect();
    const left = mark.left + mark.width / 2 - width / 2;
    tip.style.left = `${Math.max(8, Math.min(left, innerWidth - width - 8))}px`;
    tip.style.top = `${mark.bottom + 6}px`;
  };

  document.addEventListener(
    'pointermove',
    (event) => {
      const target = event.target instanceof Element ? event.target : undefined;
      const cell = target?.closest<HTMLElement>('[data-eleven-why]');
      const label = cell?.dataset.elevenWhy;
      const mark = cell && label ? markBox(cell) : undefined;
      const over =
        mark &&
        event.clientX >= mark.left - SLOP &&
        event.clientX <= mark.right + SLOP &&
        event.clientY >= mark.top - SLOP &&
        event.clientY <= mark.bottom + SLOP;
      if (!cell || !label || !mark || !over) hide();
      else if (shown !== cell) show(cell, label, mark);
    },
    { passive: true, signal },
  );
  // The tooltip is fixed in place: once the post scrolls away from it, it means nothing.
  window.addEventListener('scroll', hide, { passive: true, signal });
  document.documentElement.addEventListener('pointerleave', hide, { signal });
  signal.addEventListener('abort', hide);
}
