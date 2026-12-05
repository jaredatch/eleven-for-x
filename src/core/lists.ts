/**
 * The account lists behind the bot filter (features/bots). Eleven doesn't download lists from
 * their authors' sites: scripts/lists.ts compiles them once a day into one small feed, the
 * background fetches that feed (background/lists.ts), and the feature reads it from
 * storage.local.
 */

export const FEED_URL =
  'https://raw.githubusercontent.com/jaredatch/eleven-for-x/lists/accounts-v1.json';

/** storage.local: the last feed downloaded. */
export const LISTS_KEY = 'lists';
/** storage.local: `{ retryAt }`, when the feed is next due for a download. */
export const LISTS_CHECK_KEY = 'listsCheck';
/**
 * One published list. Accounts are X account ids (stable when a handle changes), joined with
 * newlines: a single string is cheap to store and copy between scripts, and splits into a Set
 * in well under a millisecond.
 */
export interface AccountList {
  /** Where the list comes from: its site's URL. */
  source: string;
  /**
   * Why these accounts are listed, as a code ('spam', 'ai'). The bot filter words it for the
   * collapsed line, so the feed stays language-neutral.
   */
  reason: string;
  /** Accounts flagged on repeated evidence. */
  strict: string;
  /** Everything else on the list. */
  rest: string;
}

export interface Feed {
  version: 1;
  /** ISO time the feed was compiled. */
  updated: string;
  lists: AccountList[];
}

export type Strictness = 'standard' | 'everything';

const ids = (v: unknown): v is string => typeof v === 'string' && /^[\d\n]*$/.test(v);
const text = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && v.length <= 200;

/** The feed if `data` is one this version understands; undefined for anything else. */
export function parseFeed(data: unknown): Feed | undefined {
  const feed = data as Partial<Feed> | null;
  if (feed?.version !== 1 || !text(feed.updated) || !Array.isArray(feed.lists)) return undefined;
  const valid = feed.lists.every(
    (list: Partial<AccountList> | null) =>
      list && text(list.source) && text(list.reason) && ids(list.strict) && ids(list.rest),
  );
  return valid ? (feed as Feed) : undefined;
}

/** Account id → why it's listed (the first list's reason code), for the chosen strictness. */
export function accountsIn(feed: Feed | undefined, strictness: Strictness): Map<string, string> {
  const accounts = new Map<string, string>();
  for (const list of feed?.lists ?? []) {
    const tiers = strictness === 'everything' ? [list.strict, list.rest] : [list.strict];
    for (const tier of tiers) {
      for (const id of tier.split('\n')) if (id && !accounts.has(id)) accounts.set(id, list.reason);
    }
  }
  return accounts;
}
