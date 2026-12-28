import { type CatchUpMessage, events, send } from '../../core/bridge.ts';
import { meet, setEarlyMarker } from '../../core/early.ts';
import { defineFeature } from '../../core/feature.ts';
import { entryTime, followingOrder, getTweet } from '../../core/tweets.ts';
import { xPage } from '../../x/page.ts';
import { newHomeTab, sel, selectedHomeTab } from '../../x/selectors.ts';

const STORAGE_KEY = 'catchUp';
const FOLLOWING_TAB = 1;

/** Whether Home's Following tab is currently selected on either client. */
const onFollowingTab = () =>
  xPage().client === 'new'
    ? document.querySelector(newHomeTab('following'))?.getAttribute('aria-selected') === 'true'
    : selectedHomeTab() === FOLLOWING_TAB;

/** Reading Following newest-first: the only order where "everything below here" is meaningful. */
const reading = () => onFollowingTab() && followingOrder() === 'recent';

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
  // The stop option holds X's next-page request, which is old-client only for now.
  newClient: ['dimSeen'],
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
    const page = xPage();
    const isNew = page.client === 'new';
    /** Newest post seen, persisted. Grows as you read. */
    let seenUntil = 0;
    /** When you were last reading Following, persisted. */
    let lastRead = 0;
    /** seenUntil and lastRead as they were when you arrived; the divider and stop mark use these. */
    let boundary = 0;
    let boundaryRead = 0;
    /**
     * On the new client, rows mount and unmount one by one, so the new post above the first seen
     * post can scroll away while the seen post stays (or mount after it when scrolling back up).
     * Remembering the marked post for this visit keeps the divider from disappearing or jumping.
     */
    let markerId: string | undefined;
    let markerHref: string | undefined;
    let onHome = false;
    let visit = 0;
    let notifiedReached = false;
    let lastReading: boolean | undefined;
    let saveTimer: ReturnType<typeof setTimeout> | undefined;
    let checkQueued = false;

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

    const isAd = (el: HTMLElement, id: string) => !!getTweet(id)?.promoted || page.isAd(el);
    const markerText = () => `You’re caught up · last visit ${ago(boundaryRead || boundary)}`;

    const seen = new IntersectionObserver(
      (entries) => {
        if (!onHome || !reading()) return;
        for (const entry of entries) {
          // Mostly on screen, or filling half the window for posts taller than it.
          const looked =
            entry.intersectionRatio >= 0.6 || entry.intersectionRect.height >= innerHeight / 2;
          const time = Number((entry.target as HTMLElement).dataset.elevenTime);
          if (!looked || !time) continue;
          lastRead = Date.now();
          if (time > seenUntil) seenUntil = time;
          save();
        }
      },
      { threshold: [0, 0.25, 0.5, 0.6, 0.75, 1] },
    );

    const clear = (el: HTMLElement) => {
      seen.unobserve(el);
      for (const name of ['elevenTime', 'elevenSeen', 'elevenMarker']) delete el.dataset[name];
    };

    const checkAll = () => {
      syncReading();
      const active = onHome && reading();
      if (!active) {
        if (isNew) setEarlyMarker(undefined);
        for (const el of document.querySelectorAll<HTMLElement>(
          '[data-eleven-time], [data-eleven-seen], [data-eleven-marker]',
        )) {
          clear(el);
        }
        return;
      }

      let markedEl: HTMLElement | undefined;
      let foundMarkerHref: string | undefined;

      for (const parts of page.timelines()) {
        let prevTime: number | undefined;
        let markedInList = false;

        for (const { el, kind } of parts) {
          if (kind !== 'post') {
            if (el.dataset.elevenTime !== undefined) clear(el);
            continue;
          }
          const id = page.idOf(el);
          const time = id ? entryTime(id) : undefined;
          // Leave promoted posts untouched: never dim them, mark them, or let an old ad trip the stop.
          if (!id || !time || isAd(el, id)) {
            clear(el);
            if (isNew && id && id === markerId) {
              markerId = undefined;
              markerHref = undefined;
            }
            continue;
          }

          el.dataset.elevenTime = String(time);
          seen.observe(el);

          if (!boundary || time > boundary) {
            delete el.dataset.elevenSeen;
            delete el.dataset.elevenMarker;
            if (isNew && id === markerId) {
              markerId = undefined;
              markerHref = undefined;
            }
            prevTime = time;
            continue;
          }

          // Also tell the page script from the DOM: returning to Home can show cached posts without a
          // fresh page-1 response. Sent at most once per visit; ignored if the reader already moved on.
          if (!notifiedReached) {
            notifiedReached = true;
            notifyPage({ reached: true });
          }
          el.dataset.elevenSeen = '';

          // The divider sits above the first seen post, and only when something new is above it.
          // On the new client, also honor this visit's remembered marker when the post above it
          // has unmounted (prevTime === undefined), unless a seen post is now mounted above it.
          const isTransition = prevTime !== undefined && prevTime > boundary;
          const isRemembered = isNew && id === markerId && prevTime === undefined && !markedInList;

          if (isTransition || isRemembered) {
            el.dataset.elevenMarker = markerText();
            markedInList = true;
            if (isNew) {
              markerId = id;
              markerHref = el.dataset.href;
              markedEl = el;
              foundMarkerHref = markerHref;
            }
          } else {
            delete el.dataset.elevenMarker;
            if (isNew && id === markerId) {
              markerId = undefined;
              markerHref = undefined;
            }
          }
          prevTime = time;
        }
      }

      if (isNew) {
        setEarlyMarker(foundMarkerHref ?? markerHref);
        if (markedEl) meet(markedEl);
      }
    };

    const scheduleCheck = () => {
      if (checkQueued) return;
      checkQueued = true;
      queueMicrotask(() => {
        checkQueued = false;
        if (!ctx.signal.aborted) checkAll();
      });
    };

    const onPost = (el: HTMLElement) => {
      if (isNew && onHome && reading()) {
        const id = page.idOf(el);
        const time = id ? entryTime(id) : undefined;
        if (id && time && !isAd(el, id)) {
          el.dataset.elevenTime = String(time);
          seen.observe(el);
          if (boundary && time <= boundary) {
            el.dataset.elevenSeen = '';
            // Apply the remembered marker immediately in the watch microtask so it is already in
            // place when filters and meet() run right behind it.
            if (id === markerId) el.dataset.elevenMarker = markerText();
          }
        }
      }
      scheduleCheck();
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
      markerId = undefined;
      markerHref = undefined;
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
    if (isNew) {
      ctx.watch(newHomeTab(), (tab) => {
        tabObserver.observe(tab, {
          attributes: true,
          attributeFilter: ['aria-selected'],
        });
        checkAll();
      });
    } else {
      ctx.watch(sel.homeTabs, (tabs) => {
        tabObserver.observe(tabs, {
          attributes: true,
          subtree: true,
          attributeFilter: ['aria-selected'],
        });
        checkAll();
      });
    }
    ctx.watch(page.post, onPost);

    return () => {
      notifyPage({ boundary: 0 });
      tabObserver.disconnect();
      seen.disconnect();
      if (saveTimer) {
        clearTimeout(saveTimer);
        saveTimer = undefined;
        chrome.storage.local.set({ [STORAGE_KEY]: { seenUntil, lastRead } });
      }
      if (isNew) setEarlyMarker(undefined);
      for (const el of document.querySelectorAll<HTMLElement>(
        '[data-eleven-time], [data-eleven-seen], [data-eleven-marker]',
      )) {
        clear(el);
      }
    };
  },
});
