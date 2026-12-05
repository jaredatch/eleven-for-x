/**
 * How many posts each filter has collapsed or hidden, all time and month by month, for the lines
 * in the settings panel. Counted where posts are filtered (core/collapse.ts), sent to the
 * background in batches (it is the one writer, so tabs can't overwrite each other), and kept in
 * storage.local: this device only.
 */

/** storage.local: the running counts. */
export const STATS_KEY = 'stats';

/** Feature id → posts filtered. */
export type Counts = Record<string, number>;

export interface Stats {
  total: Counts;
  /** Month (`2026-11`, local time) → that month's counts. */
  months: Record<string, Counts>;
}

export const monthOf = (date: Date) =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;

/** What is stored, as Stats. */
export function readStats(stored: unknown): Stats {
  const value = (stored ?? {}) as Partial<Stats>;
  return { total: { ...value.total }, months: { ...value.months } };
}

/** A message's counts, keeping only what a filter could have sent. */
export function validCounts(counts: unknown): Counts {
  const valid: Counts = {};
  if (!counts || typeof counts !== 'object') return valid;
  for (const [owner, n] of Object.entries(counts)) {
    if (/^[a-z]+(-[a-z]+)*$/.test(owner) && Number.isInteger(n) && n > 0) valid[owner] = n;
  }
  return valid;
}

export function addCounts(stats: Stats, counts: Counts, month: string): Stats {
  const add = (to: Counts = {}) => {
    const sum = { ...to };
    for (const [owner, n] of Object.entries(counts)) sum[owner] = (sum[owner] ?? 0) + n;
    return sum;
  };
  return {
    total: add(stats.total),
    months: { ...stats.months, [month]: add(stats.months[month]) },
  };
}

const number = (n: number) => n.toLocaleString('en-US');

/** "1,204 replies filtered so far, 310 this month." Nothing until there is something to count. */
export function statsLine(
  stats: Stats,
  owner: string,
  [one, many]: readonly [string, string],
  month: string,
): string | undefined {
  const n = stats.total[owner] ?? 0;
  if (!n) return undefined;
  const thisMonth = stats.months[month]?.[owner] ?? 0;
  // The same number twice says nothing.
  const recent = thisMonth && thisMonth !== n ? `, ${number(thisMonth)} this month` : '';
  return `${number(n)} ${n === 1 ? one : many} filtered so far${recent}.`;
}

export async function loadStats(): Promise<Stats> {
  return readStats((await chrome.storage.local.get(STATS_KEY))[STATS_KEY]);
}

/** A feature's `note`: its count, worded with the feature's own noun. */
export const filteredNote = (owner: string, nouns: readonly [string, string]) => async () =>
  statsLine(await loadStats(), owner, nouns, monthOf(new Date()));

// Each post counts once per page load, however often its cell is re-rendered or re-checked.
const counted = new Set<string>();
let pending: Counts = {};
let timer: ReturnType<typeof setTimeout> | undefined;
let listening = false;

function send() {
  clearTimeout(timer);
  timer = undefined;
  if (!Object.keys(pending).length) return;
  // No background to tell in tests, or once the extension has been updated under the page.
  try {
    chrome.runtime.sendMessage({ type: 'filtered', counts: pending })?.catch(() => {});
  } catch {}
  pending = {};
}

/** Counts post `id` as filtered by `owner`. */
export function countFiltered(owner: string, id: string) {
  if (counted.has(id)) return;
  counted.add(id);
  pending[owner] = (pending[owner] ?? 0) + 1;
  timer ??= setTimeout(send, 2000);
  if (!listening) {
    listening = true;
    window.addEventListener('pagehide', send);
  }
}
