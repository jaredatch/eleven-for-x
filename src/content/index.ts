import '../core/core.css';
import '../features/styles.css';
import { watch } from '../core/dom.ts';
import { arriving, isSetupPending } from '../core/onboarding.ts';
import { openSetup } from '../ui/onboarding/sheet.ts';
import { openSettings, toggleSettings } from '../ui/settings/view.ts';
import { sel } from '../x/selectors.ts';
import { boot, getClient, getStored } from './engine.ts';
import { startMenuLink } from './nav.ts';
import { startPacePill } from './pace.ts';

startPacePill();
startMenuLink(toggleSettings);
const booted = boot();
booted.catch((error) => console.error('[eleven] failed to start', error));

/** Settings loaded and the document parsed: which client this is has had its second look. */
const settled = booted.then(
  () =>
    new Promise<void>((done) => {
      if (document.readyState !== 'loading') done();
      else document.addEventListener('DOMContentLoaded', () => done(), { once: true });
    }),
);

const setUp = (first: boolean) =>
  openSetup({ first, openSettings: (focus) => openSettings({ focus }) });

/**
 * The set-up sheet on a new install (ui/onboarding/). The background opens ?eleven=welcome and
 * leaves a flag, because that page may be a login page, or X's new client, where Eleven is off:
 * the sheet waits for the first page that has X's menu on the old client (core/onboarding.ts
 * decides; a page with no flag and no ?eleven=welcome does nothing at all).
 */
async function firstRun(welcome: boolean) {
  if (!welcome && !(await isSetupPending())) return;
  await settled;
  const what = await arriving(welcome, getClient(), getStored());
  if (what === 'settings') openSettings();
  if (what !== 'sheet') return;
  // X's menu means a signed-in page. A login page has none, and the flag waits for a later one.
  const waiting = new AbortController();
  watch(
    sel.menuNav,
    () => {
      if (waiting.signal.aborted) return;
      waiting.abort();
      setUp(true);
    },
    waiting.signal,
  );
}

// Deep links: x.com/home?eleven=settings, ?eleven=setup, or ?eleven=<feature or page id>.
// ?eleven=welcome is where a new install lands.
const param = new URL(location.href).searchParams.get('eleven');
if (param) {
  const url = new URL(location.href);
  url.searchParams.delete('eleven');
  history.replaceState(history.state, '', url);
}
if (param === 'setup') {
  settled.then(() => (getClient() === 'new' ? openSettings() : setUp(false))).catch(() => {});
} else if (param && param !== 'welcome') {
  const open = () => openSettings({ focus: param });
  if (document.body) open();
  else document.addEventListener('DOMContentLoaded', open, { once: true });
} else {
  firstRun(param === 'welcome').catch((error) => console.error('[eleven]', error));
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
