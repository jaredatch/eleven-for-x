import { FEED_URL, type Feed, LISTS_CHECK_KEY, LISTS_KEY, parseFeed } from '../core/lists.ts';

const HOUR = 60 * 60 * 1000;

let refreshing: Promise<void> | undefined;

/**
 * Downloads the list feed when the stored copy is due: once a day, or an hour after a failed
 * try. Every x.com tab asks on load; only the first one in a while causes a request, so no
 * alarm (and no extra permission) is needed.
 */
export function refreshLists(): Promise<void> {
  refreshing ??= refresh()
    .catch((error) => console.warn('[eleven] could not refresh lists', error))
    .finally(() => {
      refreshing = undefined;
    });
  return refreshing;
}

async function refresh() {
  const data = await chrome.storage.local.get([LISTS_KEY, LISTS_CHECK_KEY]);
  const check = data[LISTS_CHECK_KEY] as { retryAt?: number } | undefined;
  // A dev build with a bundled feed (see scripts/build.ts) always uses it.
  if (!ELEVEN_DEV_FEED && Date.now() < (check?.retryAt ?? 0)) return;

  let feed: Feed | undefined;
  try {
    feed = parseFeed(ELEVEN_DEV_FEED ? JSON.parse(ELEVEN_DEV_FEED) : await download());
    if (!feed) console.warn('[eleven] the list feed is not in a format this version reads');
  } catch (error) {
    console.warn('[eleven] could not download lists', error);
  }
  const stored = data[LISTS_KEY] as Feed | undefined;
  await chrome.storage.local.set({
    [LISTS_CHECK_KEY]: { retryAt: Date.now() + (feed ? 24 * HOUR : HOUR) },
    // Open tabs rebuild their lookup when this key changes, so only write a new feed.
    ...(feed && feed.updated !== stored?.updated ? { [LISTS_KEY]: feed } : {}),
  });
}

async function download(): Promise<unknown> {
  // no-cache: the browser revalidates its own copy, so an unchanged feed is a 304. Sending
  // If-None-Match ourselves would add a CORS preflight.
  const response = await fetch(FEED_URL, { cache: 'no-cache', credentials: 'omit' });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
}
