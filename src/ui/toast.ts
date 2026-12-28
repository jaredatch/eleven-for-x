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
    display: flex;
    align-items: center;
    gap: 16px;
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
  button {
    flex: none;
    padding: 0;
    border: 0;
    background: none;
    color: inherit;
    font: inherit;
    font-weight: 700;
    text-decoration: underline;
    text-underline-offset: 2px;
    cursor: pointer;
  }
  button:hover { opacity: 0.85; }
  button:focus-visible { outline: 2px solid #fff; outline-offset: 2px; border-radius: 2px; }
`;

export interface ToastAction {
  label: string;
  onClick: () => void;
}

let host: HTMLElement | undefined;
let timer: ReturnType<typeof setTimeout> | undefined;

/**
 * Shows `message` for a few seconds, replacing any toast still up. Returns a dismiss function
 * that only closes this toast (a no-op once it has already gone or been replaced).
 */
export function toast(message: string, action?: ToastAction): () => void {
  host?.remove();
  clearTimeout(timer);
  timer = undefined;
  const style = h('style');
  style.textContent = css;
  const current = h('div', { id: 'eleven-toast-host' });

  const dismiss = () => {
    if (host !== current) return;
    clearTimeout(timer);
    timer = undefined;
    current.remove();
    host = undefined;
  };

  const button = action
    ? h(
        'button',
        {
          type: 'button',
          onClick: () => {
            if (host !== current) return;
            dismiss();
            action.onClick();
          },
        },
        action.label,
      )
    : undefined;
  const line = h('div', { role: 'status' }, message, button);
  line.style.setProperty('--accent', theme()['--accent'] ?? 'rgb(29, 155, 240)');
  current.attachShadow({ mode: 'open' }).append(style, line);
  (document.body ?? document.documentElement).append(current);
  host = current;
  // Longer messages stay up longer, as X's do; an action gives enough time to read and press.
  const minMs = action ? 8000 : 3000;
  timer = setTimeout(
    () => {
      if (host !== current) return;
      line.classList.add('leaving');
      timer = setTimeout(() => {
        if (host !== current) return;
        current.remove();
        host = undefined;
        timer = undefined;
      }, 200);
    },
    Math.max(minMs, message.length * 70),
  );
  return dismiss;
}
