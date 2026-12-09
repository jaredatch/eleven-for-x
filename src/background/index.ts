// Deliberately tiny: Eleven's work happens in the page. This welcomes new installs, routes
// toolbar clicks (on x.com the icon opens or closes the settings panel; anywhere else it shows
// the small popup: on/off switch + "Open settings"), and keeps the bot filter's list
// (lists.ts) and the filters' counts (stats.ts).

import { markSetupPending } from '../core/onboarding.ts';
import { refreshLists } from './lists.ts';
import { addFiltered } from './stats.ts';

chrome.runtime.onInstalled.addListener(async ({ reason }) => {
  if (reason !== 'install') return;
  // Unpacked dev builds reinstall constantly; don't open a tab every time.
  const self = await chrome.management.getSelf();
  if (self.installType === 'development') return;
  // The set-up sheet shows on the first signed-in page of X's old client, which may not be
  // this one (content/index.ts): the flag waits for it.
  await markSetupPending();
  await chrome.tabs.create({ url: 'https://x.com/home?eleven=welcome' });
});

// Eleven's content script announces each x.com page it runs on. For that tab, drop the popup so
// clicking the icon fires onClicked instead. Firefox resets per-tab popups when the tab
// navigates; Chrome doesn't, which onClicked handles below.
chrome.runtime.onMessage.addListener((message: { type?: string; counts?: unknown }, sender) => {
  const tabId = sender.tab?.id;
  if (message.type === 'x-tab' && tabId !== undefined) {
    chrome.action.setPopup({ tabId, popup: '' });
  }
  // From the bot filter (features/bots), while it's on.
  if (message.type === 'lists-check') refreshLists();
  // From whichever filters collapsed or hid posts (core/stats.ts).
  if (message.type === 'filtered') addFiltered(message.counts);
});

chrome.action.onClicked.addListener(async (tab) => {
  if (tab.id === undefined) return;
  // Our host permission exposes the URL of x.com tabs only.
  if (tab.url?.startsWith('https://x.com/')) {
    try {
      await chrome.tabs.sendMessage(tab.id, { type: 'toggle-panel' });
      return;
    } catch {
      // The page's content script is gone (e.g. Eleven was updated): fall through to the popup.
    }
  }
  // Chrome: this tab left x.com but kept its "no popup" setting. Restore the popup and show it.
  await chrome.action.setPopup({ tabId: tab.id, popup: 'popup.html' });
  try {
    await chrome.action.openPopup();
  } catch {
    // Not supported here; the next click shows the popup.
  }
});
