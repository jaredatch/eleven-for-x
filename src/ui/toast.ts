import { h } from '../core/dom.ts';
import { theme } from './theme.ts';

// A line at the bottom of the window saying what just happened, drawn like X's own ("Copied to
// clipboard": 12px around a line with 12px more at each side, the same in light and dark). Lives
// in its own shadow root on <body>, outside X's React tree.

const css = `
  div {
    position: fixed;
    left: 50%;
    bottom: 32px;
    transform: translateX(-50%);
    z-index: 2147483000;
    box-sizing: border-box;
    max-width: min(600px, calc(100vw - 32px));
    padding: 12px 24px;
    border-radius: 4px;
    background: var(--accent);
    color: #fff;
    font: 400 15px / 20px TwitterChirp, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto,
      Helvetica, Arial, sans-serif;
    transition: opacity 0.17s linear;
  }
  div.leaving { opacity: 0; }
`;

let host: HTMLElement | undefined;
let timer: ReturnType<typeof setTimeout> | undefined;

/** Shows `message` for a few seconds, replacing any toast still up. */
export function toast(message: string) {
  host?.remove();
  clearTimeout(timer);
  const style = h('style');
  style.textContent = css;
  const line = h('div', { role: 'status' }, message);
  line.style.setProperty('--accent', theme()['--accent'] ?? 'rgb(29, 155, 240)');
  const current = h('div', { id: 'eleven-toast-host' });
  current.attachShadow({ mode: 'open' }).append(style, line);
  (document.body ?? document.documentElement).append(current);
  host = current;
  // Longer messages stay up longer, as X's do.
  timer = setTimeout(
    () => {
      line.classList.add('leaving');
      timer = setTimeout(() => current.remove(), 200);
    },
    Math.max(3000, message.length * 70),
  );
}
