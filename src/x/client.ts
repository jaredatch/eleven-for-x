// Which of X's web clients this page is, and whether Eleven runs on it. Eleven supports the old
// one. On the rewritten client X is rolling out it switches itself off (the page script installs
// no hooks, the content script applies no classes and starts no features) unless the debug switch
// below is on, and then only features that say they support it run (`newClient` in
// core/feature.ts). The signal lives here and nowhere else.
//
// X serves the new client in two forms:
//   server-rendered  <html data-app-env data-app-version data-app-language …> from the start
//   a bare shell     <html data-app-language …>; React adds the rest when it first renders,
//                    hundreds of milliseconds after the document is parsed
// A wrong 'new' would switch Eleven off for everyone it works for, so anything unclear is 'old'.

export type XClient = 'old' | 'new';

/**
 * What the document says so far. Anything of the old client (`#react-root`, a script from
 * `responsive-web`) settles it as 'old'. Without that, the new client's two attributes or its
 * own bundles (`x-web`, preloaded in the shell's head) say 'new'. Undefined: no sign of either.
 */
function look(doc: Document): XClient | undefined {
  if (doc.getElementById('react-root')) return 'old';
  if (doc.querySelector('script[src*="/responsive-web/"]')) return 'old';
  const root = doc.documentElement;
  if (root?.getAttribute('data-app-env') && root.getAttribute('data-app-version')) return 'new';
  if (doc.querySelector('script[src*="/x-web/"], link[href*="/x-web/"]')) return 'new';
  return undefined;
}

/** The answer for a parsed document: 'new' only with a sign of the new client and none of the old. */
export function detectClient(doc: Document = document): XClient {
  return look(doc) ?? 'old';
}

/**
 * Calls back with the client as soon as the document tells, and again if that changes before it
 * is parsed, when the answer is final. By page:
 *   old                    'old' at once; one more look when parsed
 *   new, server-rendered   'new' at once
 *   new, the shell         nothing at document_start, 'new' when its head names an x-web bundle
 *   old, but carrying one of the new client's attributes
 *                          nothing (or 'new'), then 'old' as soon as #react-root or a bundle of
 *                          its own is parsed, which is still before any of X's code runs
 */
export function followClient(callback: (client: XClient) => void) {
  let current: XClient | undefined;
  const answer = (client: XClient | undefined) => {
    if (!client || client === current) return;
    current = client;
    callback(client);
  };
  if (document.readyState !== 'loading') return answer(detectClient());

  // With no sign yet it is an old page, unless `data-app-language` hints at the shell: then wait.
  const hint = document.documentElement?.hasAttribute('data-app-language');
  answer(look(document) ?? (hint ? undefined : 'old'));
  // An ordinary old page isn't watched while it is parsed, only looked at once more after.
  const observer = current === 'old' ? undefined : new MutationObserver(check);
  function check() {
    answer(look(document));
    if (current === 'old') observer?.disconnect();
  }
  observer?.observe(document, { childList: true, subtree: true });
  document.addEventListener(
    'DOMContentLoaded',
    () => {
      observer?.disconnect();
      // A watched page that turned out to be old had something of the old client in it: final.
      if (!observer || current !== 'old') answer(detectClient());
    },
    { once: true },
  );
}

/**
 * Debug switch for the work on the new client: localStorage.setItem('eleven:new-client', '1') on
 * x.com, then reload. Off by default.
 */
export function newClientOn(): boolean {
  try {
    return localStorage.getItem('eleven:new-client') === '1';
  } catch {
    return false;
  }
}

/** Whether Eleven does anything on this client. If not, it sits the page out and says so. */
export const runsOn = (client: XClient): boolean => client === 'old' || newClientOn();

// The client the last x.com page load was on, for the toolbar popup (which can't see the page).
// storage.local, this device only; not a setting, so Export/Import/Reset leave it alone.
const KEY = 'client';
const SAT_OUT = 'clientSatOut';

export async function loadClient(): Promise<XClient> {
  const data = await chrome.storage.local.get(KEY);
  return data[KEY] === 'new' ? 'new' : 'old';
}

/**
 * Whether that page was one Eleven sat out, for the popup's notice: it can't read x.com's debug
 * switch. Goes away with the switch.
 */
export async function loadSatOut(): Promise<boolean> {
  const data = await chrome.storage.local.get(SAT_OUT);
  return typeof data[SAT_OUT] === 'boolean' ? data[SAT_OUT] : (await loadClient()) === 'new';
}

/** Every page load records what it found, so 'new' doesn't outlive the pages it was true on. */
export function saveClient(client: XClient): Promise<void> {
  // One after another: a page can say 'new' and then 'old' in quick succession, and the last
  // word has to be the one that stays.
  saving = saving
    .catch(() => {})
    .then(async () => {
      const satOut = !runsOn(client);
      if ((await loadClient()) === client && (await loadSatOut()) === satOut) return;
      await chrome.storage.local.set({ [KEY]: client, [SAT_OUT]: satOut });
    });
  return saving;
}
let saving: Promise<void> = Promise.resolve();

/** The one line the settings and the popup show while Eleven is switched off for the new client. */
export const UNSUPPORTED =
  'Eleven doesn’t support the new version of X yet, so it is switched off there.';
