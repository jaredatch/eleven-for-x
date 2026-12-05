import { addCounts, monthOf, readStats, STATS_KEY, validCounts } from '../core/stats.ts';

let counting: Promise<void> = Promise.resolve();

/** Adds a tab's batch to the filtered counts. One writer, so tabs can't overwrite each other. */
export function addFiltered(counts: unknown) {
  const valid = validCounts(counts);
  if (!Object.keys(valid).length) return;
  counting = counting
    .then(async () => {
      const data = await chrome.storage.local.get(STATS_KEY);
      const stats = addCounts(readStats(data[STATS_KEY]), valid, monthOf(new Date()));
      await chrome.storage.local.set({ [STATS_KEY]: stats });
    })
    .catch((error) => console.warn('[eleven] could not save the filtered counts', error));
}
