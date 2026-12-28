import { events, type HoldKind, receive, send } from '../core/bridge.ts';
import { h } from '../core/dom.ts';

// The other half of page/pace.ts: when X's next page is held (for burst pacing or Catch-up's
// mark), a pill at the bottom of the window lets the reader ask for it. Lives in its own shadow
// root on <body>, outside X's React tree.

const css = `
  button {
    position: fixed;
    left: 50%;
    bottom: 24px;
    transform: translateX(-50%);
    z-index: 2147483000;
    padding: 10px 18px;
    border: 0;
    border-radius: 9999px;
    background: rgb(29, 155, 240);
    color: #fff;
    font: 700 15px / 20px TwitterChirp, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto,
      sans-serif;
    box-shadow: 0 4px 16px rgba(0, 0, 0, 0.25);
    cursor: pointer;
  }
  button:hover { background: rgb(26, 140, 216); }
  button:focus-visible { outline: 2px solid #fff; outline-offset: -4px; }
`;

const labels: Record<HoldKind, string> = {
  replies: 'Show more replies',
  timeline: 'Show more posts',
  search: 'Show more results',
  'catch-up': 'You’re caught up · show older posts',
};

const titles: Record<HoldKind, string> = {
  replies: 'Eleven paused loading so X doesn’t see a burst of requests',
  timeline: 'Eleven paused loading so X doesn’t see a burst of requests',
  search: 'Eleven paused loading so X doesn’t see a burst of requests',
  'catch-up': 'Eleven paused loading at where you left off',
};

let host: HTMLElement | undefined;

function hide() {
  host?.remove();
  host = undefined;
}

function show(kind: HoldKind) {
  hide();
  const style = h('style');
  style.textContent = css;
  const button = h(
    'button',
    {
      type: 'button',
      title: titles[kind] ?? titles.timeline,
      onClick: () => {
        hide();
        send(events.paceRelease);
      },
    },
    labels[kind] ?? labels.timeline,
  );
  host = h('div', { id: 'eleven-pace-host' });
  host.attachShadow({ mode: 'open' }).append(style, button);
  (document.body ?? document.documentElement).append(host);
}

export function startPacePill(signal?: AbortSignal) {
  receive<HoldKind>(events.paceHeld, show, signal);
  receive(events.paceCleared, hide, signal);
  signal?.addEventListener('abort', hide, { once: true });
}
