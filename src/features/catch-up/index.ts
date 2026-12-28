import { type CatchUpMessage, events, send } from '../../core/bridge.ts';
import { tweetIdOf } from '../../core/dom.ts';
import { defineFeature } from '../../core/feature.ts';
import { entryTime, followingOrder, getTweet } from '../../core/tweets.ts';
import { sel, selectedHomeTab } from '../../x/selectors.ts';

const STORAGE_KEY = 'catchUp';
const FOLLOWING_TAB = 1;

/** Reading Following newest-first: the only order where "everything below here" is meaningful. */
const reading = () => selectedHomeTab() === FOLLOWING_TAB && followingOrder() === 'recent';

export function ago(time: number, now = Date.now()): string {
  const minutes = Math.round((now - time) / 60000);
  if (minutes < 60) return `${Math.max(minutes, 1)}m ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  return `${Math.round(hours / 24)}d ago`;
}

/**
 * Remembers the newest Following post you've actually looked at. Next visit, a divider marks
 * where new posts end: everything below it you've already seen. Only in Recent order: Popular
 * (and For you) reshuffle on every load, so "below here" means nothing there. In those it does
 * nothing at all, and keeps your place for when you're back in Recent.
 */
export default defineFeature({
  id: 'catch-up',
  name: 'Catch-up',
  description: 'Marks where you left off in Following, so you know when you’re caught up.',
  default: false,
  keywords: [
    'last read',
    'left off',
    'new posts',
    'seen',
    'unread',
    'stop',
    'pause',
    'older posts',
  ],
  options: {
    stop: {
      type: 'toggle',
      default: true,
      label: 'Stop at where you left off',
      description:
        'Waits to load older posts once you’ve reached your last visit, until you ask for them.',
    },
    dimSeen: { type: 'toggle', default: false, label: 'Dim posts you’ve already seen' },
  },
  run(ctx) {
    /** Newest post seen, persisted. Grows as you read. */
    let seenUntil = 0;
    /** When you were last reading Following, persisted. */
    let lastRead = 0;
    /** seenUntil and lastRead as they were when you arrived; the divider and stop mark use these. */
    let boundary = 0;
    let boundaryRead = 0;
    let onHome = false;
    let visit = 0;
    let notifiedReached = false;
    let lastReading: boolean | undefined;
    let saveTimer: ReturnType<typeof setTimeout> | undefined;

    const notifyPage = (message: CatchUpMessage) => {
      if (ctx.options.stop) send(events.catchUp, message);
    };

    const syncReading = () => {
      if (!onHome || !boundary) return;
      const active = reading();
      if (active === lastReading) return;
      lastReading = active;
      notifyPage({ reading: active });
    };

    const save = () => {
      saveTimer ??= setTimeout(() => {
        saveTimer = undefined;
        chrome.storage.local.set({ [STORAGE_KEY]: { seenUntil, lastRead } });
      }, 2000);
    };

    const seen = new IntersectionObserver(
      (entries) => {
        if (!reading()) return;
        for (const entry of entries) {
          // Mostly on screen, or filling half the window for posts taller than it.
          const looked =
            entry.intersectionRatio >= 0.6 || entry.intersectionRect.height >= innerHeight / 2;
          const time = Number((entry.target as HTMLElement).dataset.elevenTime);
          if (!looked) continue;
          lastRead = Date.now();
          if (time > seenUntil) seenUntil = time;
          save();
        }
      },
      { threshold: [0, 0.25, 0.5, 0.6, 0.75, 1] },
    );

    const clear = (cell: HTMLElement) => {
      seen.unobserve(cell);
      for (const name of ['elevenTime', 'elevenSeen', 'elevenMarker']) delete cell.dataset[name];
    };

    const check = (cell: HTMLElement) => {
      const article = cell.querySelector(sel.tweet);
      const id = article && tweetIdOf(article);
      const time = id ? entryTime(id) : undefined;
      // Leave promoted posts untouched: never dim them, mark them, or let an old ad trip the stop.
      if (!onHome || !id || !time || getTweet(id)?.promoted || !reading()) return clear(cell);

      cell.dataset.elevenTime = String(time);
      seen.observe(cell);
      if (!boundary || time > boundary) {
        delete cell.dataset.elevenSeen;
        delete cell.dataset.elevenMarker;
        return;
      }
      // Also tell the page script from the DOM: returning to Home can show cached posts without a
      // fresh page-1 response. Sent at most once per visit; ignored if the reader already moved on.
      if (!notifiedReached) {
        notifiedReached = true;
        notifyPage({ reached: true });
      }
      cell.dataset.elevenSeen = '';
      // The divider sits above the first seen post, and only when something new is above it.
      let previous = cell.previousElementSibling as HTMLElement | null;
      while (previous && !previous.dataset.elevenTime) {
        previous = previous.previousElementSibling as HTMLElement | null;
      }
      if (previous && Number(previous.dataset.elevenTime) > boundary) {
        cell.dataset.elevenMarker = `You’re caught up · last visit ${ago(boundaryRead || boundary)}`;
      } else {
        delete cell.dataset.elevenMarker;
      }
    };
    const checkAll = () => {
      syncReading();
      for (const cell of document.querySelectorAll<HTMLElement>(sel.cell)) check(cell);
    };

    // Home tabs switch without changing URL or necessarily making a request (cached tabs), so
    // watch aria-selected to keep Catch-up's pill and markers tied to Following (Recent order).
    const tabObserver = new MutationObserver(checkAll);

    const loaded = chrome.storage.local.get(STORAGE_KEY).then((data) => {
      const stored = data[STORAGE_KEY] as { seenUntil?: number; lastRead?: number } | undefined;
      seenUntil = Math.max(seenUntil, stored?.seenUntil ?? 0);
      lastRead = Math.max(lastRead, stored?.lastRead ?? 0);
    });

    ctx.onRoute(async (route) => {
      const current = ++visit;
      onHome = route.name === 'home';
      notifiedReached = false;
      lastReading = undefined;
      if (!onHome) {
        notifyPage({ boundary: 0 });
        checkAll();
        return;
      }
      await loaded;
      if (ctx.signal.aborted || current !== visit) return;
      // Each arrival on Home is a new visit: the divider and stop mark move to what you'd seen by now.
      boundary = seenUntil;
      boundaryRead = lastRead;
      notifyPage({ boundary });
      checkAll();
    });
    ctx.onData(checkAll);
    ctx.watch(sel.homeTabs, (tabs) => {
      tabObserver.observe(tabs, {
        attributes: true,
        subtree: true,
        attributeFilter: ['aria-selected'],
      });
      checkAll();
    });
    ctx.watch(sel.cell, check);

    return () => {
      notifyPage({ boundary: 0 });
      tabObserver.disconnect();
      seen.disconnect();
      if (saveTimer) chrome.storage.local.set({ [STORAGE_KEY]: { seenUntil, lastRead } });
      for (const cell of document.querySelectorAll<HTMLElement>('[data-eleven-time]')) clear(cell);
    };
  },
});
