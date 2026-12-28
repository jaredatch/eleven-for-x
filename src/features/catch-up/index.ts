import {
  type CatchUpMessage,
  events,
  readFollowingPopularOverride,
  receive,
  send,
} from '../../core/bridge.ts';
import { meet, setEarlyMarker } from '../../core/early.ts';
import { defineFeature } from '../../core/feature.ts';
import { entryTime, type FollowingOrder, followingOrder, getTweet } from '../../core/tweets.ts';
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
const isFollowingRecent = () => onFollowingTab() && followingOrder() === 'recent';

/** Eleven's settings view covers the feed while open, so nothing underneath counts as read. */
const settingsOpen = () => 'elevenSettings' in document.documentElement.dataset;

/** Whether the post is hidden outright (by a filter or an active view). */
const isHidden = (el: HTMLElement) =>
  el.dataset.elevenHidden !== undefined || el.dataset.elevenAside !== undefined;

/** Whether the post's own content is actually shown to the reader (not collapsed, hidden or aside). */
const contentShown = (el: HTMLElement) =>
  !isHidden(el) &&
  (el.dataset.elevenCollapsed === undefined || el.dataset.elevenOpen !== undefined);

const STATE_ATTRS = [
  'data-eleven-hidden',
  'data-eleven-collapsed',
  'data-eleven-open',
  'data-eleven-aside',
];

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
    // Old client only: once the reader picks Popular in X's sort menu, Catch-up stands down right
    // away (no stop, no new marks) until a fresh first page in Recent order arrives again.
    let stoodDown = !isNew && readFollowingPopularOverride();
    let saveTimer: ReturnType<typeof setTimeout> | undefined;
    let checkQueued = false;

    const reading = () => isFollowingRecent() && !stoodDown;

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

    /** Posts currently meeting the on-screen geometry threshold, even if not yet readable. */
    const onScreen = new Set<HTMLElement>();
    /** Elements already observed by `stateObserver` so re-checks stay cheap. */
    const watchedState = new WeakSet<HTMLElement>();

    const clear = (el: HTMLElement) => {
      onScreen.delete(el);
      seen.unobserve(el);
      for (const name of ['elevenTime', 'elevenSeen', 'elevenMarker']) delete el.dataset[name];
    };

    /**
     * Advances the reader's place if `el` is actually readable right now. Re-checks identity and
     * ad state live so an ad flagged after mount can never advance `seenUntil`.
     */
    const countIfReadable = (el: HTMLElement) => {
      if (!el.isConnected) {
        onScreen.delete(el);
        return;
      }
      if (!onHome || !reading() || settingsOpen() || !contentShown(el)) return;
      const id = page.idOf(el);
      const time = id ? entryTime(id) : undefined;
      if (!id || !time || isAd(el, id)) {
        clear(el);
        if (isNew && id && id === markerId) scheduleCheck();
        return;
      }
      lastRead = Date.now();
      if (time > seenUntil) seenUntil = time;
      save();
    };

    const recount = () => {
      for (const el of [...onScreen]) countIfReadable(el);
    };

    const seen = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const el = entry.target as HTMLElement;
          // Mostly on screen, or filling half the window for posts taller than it.
          const looked =
            entry.intersectionRatio >= 0.6 || entry.intersectionRect.height >= innerHeight / 2;
          if (looked && el.dataset.elevenTime !== undefined) {
            onScreen.add(el);
            countIfReadable(el);
          } else {
            onScreen.delete(el);
          }
        }
      },
      { threshold: [0, 0.25, 0.5, 0.6, 0.75, 1] },
    );

    // Watch filter/view visibility changes on observed posts: opening a collapsed post counts it
    // immediately if it is already on screen, and hiding/unhiding a post on the new client moves
    // the divider off hidden posts.
    const stateObserver = new MutationObserver((mutations) => {
      let hiddenChanged = false;
      const changed = new Set<HTMLElement>();
      for (const mutation of mutations) {
        if (!(mutation.target instanceof HTMLElement)) continue;
        changed.add(mutation.target);
        if (
          mutation.attributeName === 'data-eleven-hidden' ||
          mutation.attributeName === 'data-eleven-aside'
        ) {
          hiddenChanged = true;
        }
      }
      for (const el of changed) {
        if (onScreen.has(el)) countIfReadable(el);
      }
      if (isNew && hiddenChanged) scheduleCheck();
    });

    // When Eleven's settings view closes over Following, count any readable posts already on screen.
    const rootObserver = new MutationObserver(() => {
      if (!settingsOpen()) recount();
    });
    rootObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-eleven-settings'],
    });

    const observePost = (el: HTMLElement) => {
      seen.observe(el);
      if (!watchedState.has(el)) {
        watchedState.add(el);
        stateObserver.observe(el, { attributes: true, attributeFilter: STATE_ATTRS });
      }
    };

    /** Old client: per-cell check among its own preceding siblings. */
    const checkOld = (cell: HTMLElement) => {
      const id = page.idOf(cell);
      const time = id ? entryTime(id) : undefined;
      // Leave promoted posts untouched: never dim them, mark them, or let an old ad trip the stop.
      if (!onHome || !id || !time || isAd(cell, id) || !reading()) return clear(cell);

      cell.dataset.elevenTime = String(time);
      observePost(cell);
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
        cell.dataset.elevenMarker = markerText();
      } else {
        delete cell.dataset.elevenMarker;
      }
    };

    /** New client: pick at most one visible (non-hidden) seen post across the page as the divider. */
    const checkNew = () => {
      const active = onHome && reading();
      if (!active) {
        onScreen.clear();
        setEarlyMarker(undefined);
        for (const el of document.querySelectorAll<HTMLElement>(
          '[data-eleven-time], [data-eleven-seen], [data-eleven-marker]',
        )) {
          clear(el);
        }
        return;
      }

      // Drop a remembered marker whose time disappeared or rose above the boundary, or that turned
      // out to be an ad — even while its row is unmounted.
      if (markerId) {
        const rememberedTime = entryTime(markerId);
        if (!rememberedTime || rememberedTime > boundary || getTweet(markerId)?.promoted) {
          markerId = undefined;
          markerHref = undefined;
        }
      }

      const allPosts: HTMLElement[] = [];
      let rememberedEl: HTMLElement | undefined;
      let handoffEl: HTMLElement | undefined;
      let firstTransitionEl: HTMLElement | undefined;

      for (const parts of page.timelines()) {
        let sawNew = false;
        let sawVisibleSeen = false;
        let handoff = false;

        for (const { el, kind } of parts) {
          if (kind !== 'post') {
            if (el.dataset.elevenTime !== undefined) clear(el);
            continue;
          }
          allPosts.push(el);
          const id = page.idOf(el);
          const time = id ? entryTime(id) : undefined;
          // Leave promoted posts untouched: never dim them, mark them, or count them.
          if (!id || !time || isAd(el, id)) {
            clear(el);
            if (id && id === markerId) {
              markerId = undefined;
              markerHref = undefined;
            }
            continue;
          }

          el.dataset.elevenTime = String(time);
          observePost(el);

          if (!boundary || time > boundary) {
            delete el.dataset.elevenSeen;
            if (id === markerId) {
              markerId = undefined;
              markerHref = undefined;
            }
            sawNew = true;
            handoff = false;
            continue;
          }

          el.dataset.elevenSeen = '';
          if (isHidden(el)) {
            // A hidden post never carries the divider on the new client. If the remembered post
            // itself became hidden while mounted, hand the divider to the next visible seen post.
            if (id === markerId) {
              markerId = undefined;
              markerHref = undefined;
              if (!sawVisibleSeen) handoff = true;
            }
            continue;
          }

          if (id === markerId) {
            if (!sawVisibleSeen && !rememberedEl) {
              rememberedEl = el;
            } else if (!rememberedEl) {
              // Another visible seen post sits above it now, so it is no longer the first seen one.
              markerId = undefined;
              markerHref = undefined;
            }
          } else if (handoff && !handoffEl) {
            handoffEl = el;
            handoff = false;
          }

          if (sawNew && !firstTransitionEl) {
            firstTransitionEl = el;
          }
          sawVisibleSeen = true;
        }
      }

      // Pick at most one post across the whole page:
      // 1. Keep this visit's remembered post if it is mounted and still first among visible seen posts.
      // 2. If the remembered post is still valid and simply scrolled away, keep it remembered and
      //    mark nothing else on screen (avoiding a second divider on a later mixed transition).
      // 3. Otherwise, take a handoff from a just-hidden remembered post, or the first new -> visible
      //    seen transition on the page.
      let chosen: HTMLElement | undefined;
      if (rememberedEl) {
        chosen = rememberedEl;
      } else if (!markerId) {
        chosen = handoffEl ?? firstTransitionEl;
      }

      for (const el of allPosts) {
        if (el === chosen) el.dataset.elevenMarker = markerText();
        else delete el.dataset.elevenMarker;
      }
      for (const el of document.querySelectorAll<HTMLElement>('[data-eleven-marker]')) {
        if (el !== chosen) delete el.dataset.elevenMarker;
      }

      if (chosen) {
        markerId = page.idOf(chosen);
        markerHref = chosen.dataset.href;
        setEarlyMarker(markerHref);
        meet(chosen);
      } else {
        setEarlyMarker(markerHref);
      }
    };

    const checkAll = () => {
      syncReading();
      if (isNew) return checkNew();
      for (const cell of document.querySelectorAll<HTMLElement>(sel.cell)) checkOld(cell);
    };

    const scheduleCheck = () => {
      if (checkQueued) return;
      checkQueued = true;
      queueMicrotask(() => {
        checkQueued = false;
        if (!ctx.signal.aborted) checkAll();
      });
    };

    const onNewPost = (el: HTMLElement) => {
      if (onHome && reading()) {
        const id = page.idOf(el);
        const time = id ? entryTime(id) : undefined;
        if (id && time && !isAd(el, id)) {
          el.dataset.elevenTime = String(time);
          observePost(el);
          if (boundary && time <= boundary) {
            el.dataset.elevenSeen = '';
            // Apply the remembered marker immediately in the watch microtask so it is already in
            // place when filters and meet() run right behind it; checkNew() confirms or moves it
            // in the next microtask before paint.
            if (id === markerId && !isHidden(el)) el.dataset.elevenMarker = markerText();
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
    if (!isNew) {
      receive<boolean>(
        events.followingOverride,
        (active) => {
          if (!active) return;
          stoodDown = true;
          checkAll();
        },
        ctx.signal,
      );
      receive<FollowingOrder | undefined>(
        events.followingFirstPage,
        (order) => {
          if (order !== 'recent' || !stoodDown) return;
          stoodDown = false;
          checkAll();
        },
        ctx.signal,
      );
    }
    if (isNew) {
      ctx.watch(newHomeTab(), (tab) => {
        tabObserver.observe(tab, {
          attributes: true,
          attributeFilter: ['aria-selected'],
        });
        checkAll();
      });
      ctx.watch(page.post, onNewPost);
    } else {
      ctx.watch(sel.homeTabs, (tabs) => {
        tabObserver.observe(tabs, {
          attributes: true,
          subtree: true,
          attributeFilter: ['aria-selected'],
        });
        checkAll();
      });
      ctx.watch(sel.cell, checkOld);
    }

    return () => {
      notifyPage({ boundary: 0 });
      tabObserver.disconnect();
      stateObserver.disconnect();
      rootObserver.disconnect();
      seen.disconnect();
      onScreen.clear();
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
