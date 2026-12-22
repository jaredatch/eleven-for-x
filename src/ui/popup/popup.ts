// The toolbar popup, shown away from x.com (on x.com the icon opens the in-page panel instead):
// Eleven's on/off switch and a way to get to the settings. Also the manifest's Options page.
import { h } from '../../core/dom.ts';
import { detectBrowser, reportUrl } from '../../core/report.ts';
import {
  isEnabled,
  loadSettings,
  onSettingsChanged,
  type StoredSettings,
  saveSettings,
  withEnabled,
} from '../../core/settings.ts';
import { loadClient, loadSatOut, UNSUPPORTED, type XClient } from '../../x/client.ts';
import './popup.css';

let stored: StoredSettings = {};
/** The client the last x.com page was on, and whether Eleven sat it out. */
let client: XClient = 'old';
let satOut = false;

const master = h('input', { type: 'checkbox', role: 'switch', 'aria-label': 'Eleven on' });
master.addEventListener('change', () => {
  stored = withEnabled(stored, master.checked);
  render();
  saveSettings(stored);
});

const status = h('p', { class: 'status' });
const openButton = h('button', { type: 'button', class: 'primary' }, 'Open settings');
openButton.addEventListener('click', async () => {
  await openSettings();
  window.close();
});

const problemUrl = () =>
  reportUrl({
    version: chrome.runtime.getManifest().version,
    client,
    browser: detectBrowser(navigator.userAgent),
  });

const problemLink = () =>
  h(
    'a',
    {
      class: 'link',
      href: problemUrl(),
      target: '_blank',
      rel: 'noopener noreferrer',
    },
    'Report a problem',
  );

const footerLink = problemLink();
const footer = h('footer', {}, footerLink);

document.body.append(
  h(
    'header',
    {},
    h('h1', {}, 'Eleven'),
    h('label', { class: 'switch', title: 'Turn all of Eleven on or off' }, master, h('span')),
  ),
  h('main', {}, status, openButton),
  footer,
);

/** Opens the panel in an x.com tab: the current one, else the last one used, else a new one. */
async function openSettings() {
  const tabs = await chrome.tabs.query({ url: 'https://x.com/*' });
  const [current] = await chrome.tabs.query({ active: true, currentWindow: true });
  const tab =
    tabs.find((t) => t.id === current?.id) ??
    tabs.sort((a, b) => (b.lastAccessed ?? 0) - (a.lastAccessed ?? 0))[0];
  if (tab?.id === undefined) {
    await chrome.tabs.create({ url: 'https://x.com/home?eleven=settings' });
    return;
  }
  await chrome.tabs.update(tab.id, { active: true });
  await chrome.windows.update(tab.windowId, { focused: true });
  try {
    await chrome.tabs.sendMessage(tab.id, { type: 'open-panel' });
  } catch {
    // Eleven isn't running in that page (e.g. it loaded before an update): reload it with the
    // settings deep link.
    const url = new URL(tab.url ?? 'https://x.com/home');
    url.searchParams.set('eleven', 'settings');
    await chrome.tabs.update(tab.id, { url: url.href });
  }
}

function render() {
  const enabled = isEnabled(stored);
  const unsupported = enabled && satOut;
  master.checked = enabled;
  footerLink.href = problemUrl();
  // When the notice already carries the link, don't repeat it right below the button.
  footer.hidden = unsupported;
  if (!enabled) {
    status.textContent = 'Eleven is off. X.com looks the way X made it.';
  } else if (unsupported) {
    status.replaceChildren(`${UNSUPPORTED} `, problemLink());
  } else {
    status.textContent =
      'Settings live on X.com: open them from Eleven in X’s menu, or click this icon on an X.com tab.';
  }
}

onSettingsChanged((next) => {
  stored = next;
  render();
});
loadSettings().then((next) => {
  stored = next;
  render();
});
// As the Options page (about:addons, chrome://extensions) this same page opens in a tab of its
// own: the settings live on x.com, so go there and close the tab. A toolbar popup has no tab.
chrome.tabs
  .getCurrent()
  .then(async (own) => {
    if (own?.id === undefined) return;
    await openSettings();
    await chrome.tabs.remove(own.id);
  })
  .catch(() => {});

Promise.all([loadClient(), loadSatOut()])
  .then((next) => {
    [client, satOut] = next;
    render();
  })
  .catch(() => {});
