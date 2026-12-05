import '../core/core.css';
import '../features/styles.css';
import { openSettings, toggleSettings } from '../ui/settings/view.ts';
import { boot } from './engine.ts';
import { startMenuLink } from './nav.ts';
import { startPacePill } from './pace.ts';

startPacePill();
startMenuLink(toggleSettings);
boot().catch((error) => console.error('[eleven] failed to start', error));

// Deep links: x.com/home?eleven=settings, ?eleven=welcome, or ?eleven=<feature or page id>.
const param = new URL(location.href).searchParams.get('eleven');
if (param) {
  const url = new URL(location.href);
  url.searchParams.delete('eleven');
  history.replaceState(history.state, '', url);
  const open = () => openSettings({ welcome: param === 'welcome', focus: param });
  if (document.body) open();
  else document.addEventListener('DOMContentLoaded', open, { once: true });
}

// Answered, so the sender (popup, background) can tell "done" from "nobody is listening".
chrome.runtime.onMessage.addListener((message: { type?: string }, _sender, sendResponse) => {
  if (message.type !== 'toggle-panel' && message.type !== 'open-panel') return;
  if (message.type === 'toggle-panel') toggleSettings();
  else openSettings();
  sendResponse(true);
});

// Tell the background this tab is X, so the toolbar icon toggles the settings instead of the popup.
chrome.runtime.sendMessage({ type: 'x-tab' }).catch(() => {});

// "g then x" opens settings, alongside X's own g-prefixed shortcuts (g h, g n, …).
let pendingG = Number.NEGATIVE_INFINITY;
document.addEventListener('keydown', (event) => {
  // composedPath sees through shadow roots, so typing in Eleven's own settings doesn't count.
  const target = event.composedPath()[0] as HTMLElement | undefined;
  if (event.metaKey || event.ctrlKey || event.altKey || target?.isContentEditable) return;
  if (target && /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName)) return;
  if (event.key === 'g') pendingG = event.timeStamp;
  else if (event.key === 'x' && event.timeStamp - pendingG < 1000) {
    pendingG = Number.NEGATIVE_INFINITY;
    // Opening focuses the search box: without this, the "x" being pressed is typed into it.
    event.preventDefault();
    toggleSettings();
  }
});
