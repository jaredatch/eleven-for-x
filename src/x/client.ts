// Which of X's web clients this page is. Eleven supports the old one only: on the rewritten
// client X is rolling out it switches itself off (the page script installs no hooks, the content
// script applies no classes and starts no features). The signal lives here and nowhere else.

export type XClient = 'old' | 'new';

/**
 * 'new' only when <html> carries both attributes the rewritten client is served with
 * (`data-app-env`, `data-app-version`; there from document_start) and nothing of the old client
 * is in the document (`#react-root`, a bundle from `responsive-web`). Anything else is 'old':
 * a wrong 'new' would switch Eleven off for everyone it works for, a wrong 'old' only leaves it
 * as it was before this check existed.
 */
export function detectClient(doc: Document = document): XClient {
  const root = doc.documentElement;
  if (!root?.getAttribute('data-app-env') || !root.getAttribute('data-app-version')) return 'old';
  if (doc.getElementById('react-root')) return 'old';
  if (doc.querySelector('script[src*="/responsive-web/"]')) return 'old';
  return 'new';
}

/**
 * Looks once more when the document has been parsed, and calls back if the answer changed. At
 * document_start only <html> exists, so the first look can't see the old client's markup (or
 * attributes X's code adds later). One listener, gone after it fires.
 */
export function recheckClient(first: XClient, changed: (client: XClient) => void) {
  if (document.readyState !== 'loading') return;
  document.addEventListener(
    'DOMContentLoaded',
    () => {
      const client = detectClient();
      if (client !== first) changed(client);
    },
    { once: true },
  );
}

// The client the last x.com page load was on, for the toolbar popup (which can't see the page).
// storage.local, this device only; not a setting, so Export/Import/Reset leave it alone.
const KEY = 'client';

export async function loadClient(): Promise<XClient> {
  const data = await chrome.storage.local.get(KEY);
  return data[KEY] === 'new' ? 'new' : 'old';
}

/** Every page load records what it found, so 'new' doesn't outlive the pages it was true on. */
export function saveClient(client: XClient): Promise<void> {
  // One after another: a page can say 'new' and then 'old' in quick succession, and the last
  // word has to be the one that stays.
  saving = saving
    .catch(() => {})
    .then(async () => {
      if ((await loadClient()) !== client) await chrome.storage.local.set({ [KEY]: client });
    });
  return saving;
}
let saving: Promise<void> = Promise.resolve();

/** The one line the settings and the popup show while Eleven is switched off for the new client. */
export const UNSUPPORTED =
  'Eleven doesn’t support the new version of X yet, so it is switched off there.';
