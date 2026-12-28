import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type CatchUpMessage, events, receive } from '../src/core/bridge.ts';
import { releaseAll, treat } from '../src/core/collapse.ts';
import { h, watch } from '../src/core/dom.ts';
import { type FeatureContext, stateOn, supports } from '../src/core/feature.ts';
import type { Route } from '../src/core/route.ts';
import { resolve } from '../src/core/settings.ts';
import { addEntries, addTweets, setFollowingOrder } from '../src/core/tweets.ts';
import catchUp from '../src/features/catch-up/index.ts';
import reposts from '../src/features/reposts/index.ts';
import { setXPage } from '../src/x/page.ts';
import { post as newPost, row, rowAt, timeline } from './helpers/x-new.ts';

const settled = () => new Promise((resolve) => setTimeout(resolve));

function mountFollowingPage(tweetIds: string[]) {
  document.body.innerHTML = `
    <div data-testid="primaryColumn">
      <nav><div role="tablist">
        <div><div role="tab" aria-selected="false">For you</div></div>
        <div><div role="tab" aria-selected="true">Following</div></div>
      </div></nav>
      <div>
        ${tweetIds
          .map(
            (id) =>
              `<div data-testid="cellInnerDiv"><article data-testid="tweet"><a href="/alice/status/${id}"><time></time></a></article></div>`,
          )
          .join('')}
      </div>
    </div>`;
}

describe('catch-up stop option', () => {
  let scope = new AbortController();
  let messages: CatchUpMessage[] = [];
  let routeCb: ((route: Route) => void) | undefined;
  let dataCb: (() => void) | undefined;
  let cleanup: (() => void) | undefined;

  const start = (stop: boolean) => {
    const controller = new AbortController();
    const ctx: FeatureContext<{
      stop: { type: 'toggle'; default: true; label: string };
      dimSeen: { type: 'toggle'; default: false; label: string };
    }> = {
      options: { stop, dimSeen: false },
      signal: controller.signal,
      watch(selector, cb) {
        for (const el of document.querySelectorAll<HTMLElement>(selector)) cb(el);
      },
      onRoute(cb) {
        routeCb = cb;
        cb({ name: 'home', path: '/home' });
      },
      onData(cb) {
        dataCb = cb;
      },
    };
    const stopFeature = catchUp.run?.(ctx) ?? undefined;
    cleanup = () => {
      controller.abort();
      stopFeature?.();
    };
  };

  beforeEach(() => {
    scope = new AbortController();
    messages = [];
    routeCb = undefined;
    dataCb = undefined;
    cleanup = undefined;
    vi.stubGlobal(
      'IntersectionObserver',
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );
    receive<CatchUpMessage>(events.catchUp, (msg) => messages.push(msg), scope.signal);
    setFollowingOrder('recent');
  });

  afterEach(() => {
    cleanup?.();
    scope.abort();
    vi.unstubAllGlobals();
    document.body.replaceChildren();
    (chrome.storage.local as unknown as { clear(): void }).clear();
  });

  it('defaults stop to on and never enables ordinary pacing on Following', () => {
    expect(catchUp.options?.stop.default).toBe(true);
    expect(catchUp.page).toBeUndefined();
  });

  it('sends the mark on Home arrival, reports cached seen posts once, and clears on leave or stop', async () => {
    await chrome.storage.local.set({
      catchUp: { seenUntil: 1_700_000_000_000, lastRead: 1_700_000_000_000 },
    });
    addEntries([
      { time: 1_700_000_060_000, ids: ['501'] },
      { time: 1_699_999_900_000, ids: ['502'] },
      { time: 1_699_999_800_000, ids: ['503'] },
    ]);
    mountFollowingPage(['501', '502', '503']);

    start(true);
    await settled();

    // Mark sent once on Home arrival, reading state reported, and DOM reach reported at most once.
    expect(messages).toEqual([
      { boundary: 1_700_000_000_000 },
      { reading: true },
      { reached: true },
    ]);

    // Additional data checks during the same visit do not re-send reached or reading.
    dataCb?.();
    expect(messages).toEqual([
      { boundary: 1_700_000_000_000 },
      { reading: true },
      { reached: true },
    ]);

    // Leaving Home clears the mark.
    routeCb?.({ name: 'explore', path: '/explore' });
    expect(messages.at(-1)).toEqual({ boundary: 0 });

    // Stopping also clears.
    routeCb?.({ name: 'home', path: '/home' });
    await settled();
    expect(messages.slice(-3)).toEqual([
      { boundary: 1_700_000_000_000 },
      { reading: true },
      { reached: true },
    ]);

    cleanup?.();
    cleanup = undefined;
    expect(messages.at(-1)).toEqual({ boundary: 0 });
  });

  it('sends boundary 0 on a first visit (no saved mark) and sends nothing when stop is off', async () => {
    mountFollowingPage(['601']);
    addEntries([{ time: 1_700_000_000_000, ids: ['601'] }]);

    start(true);
    await settled();
    expect(messages).toEqual([{ boundary: 0 }]);

    cleanup?.();
    cleanup = undefined;
    messages = [];

    await chrome.storage.local.set({
      catchUp: { seenUntil: 1_700_000_000_000, lastRead: 1_700_000_000_000 },
    });
    start(false);
    await settled();
    expect(messages).toEqual([]);
  });

  it('reports reading changes when switching Home tabs or Following sort order', async () => {
    await chrome.storage.local.set({
      catchUp: { seenUntil: 1_700_000_000_000, lastRead: 1_700_000_000_000 },
    });
    mountFollowingPage(['701']);

    start(true);
    await settled();
    expect(messages).toEqual([{ boundary: 1_700_000_000_000 }, { reading: true }]);

    const tabs = document.querySelectorAll<HTMLElement>('[role="tab"]');
    const [forYou, following] = [tabs[0], tabs[1]];
    // Switch to For you tab.
    forYou?.setAttribute('aria-selected', 'true');
    following?.setAttribute('aria-selected', 'false');
    await settled();
    expect(messages.at(-1)).toEqual({ reading: false });

    // Switch back to Following tab.
    forYou?.setAttribute('aria-selected', 'false');
    following?.setAttribute('aria-selected', 'true');
    await settled();
    expect(messages.at(-1)).toEqual({ reading: true });

    // Switch Following to Popular order and back to Recent.
    setFollowingOrder('popular');
    dataCb?.();
    expect(messages.at(-1)).toEqual({ reading: false });

    setFollowingOrder('recent');
    dataCb?.();
    expect(messages.at(-1)).toEqual({ reading: true });
  });

  it('ignores promoted posts for reached, seen dimming, and the Catch-up divider', async () => {
    await chrome.storage.local.set({
      catchUp: { seenUntil: 1_700_000_000_000, lastRead: 1_700_000_000_000 },
    });
    // Real post 801 is new; promoted post 802 carries an old timestamp; real post 803 is old.
    addTweets([
      { id: '801', authorId: '1', handle: 'ada', text: 'new post' },
      { id: '802', authorId: '2', handle: 'promo', text: 'ad', promoted: true },
      { id: '803', authorId: '3', handle: 'bob', text: 'old post' },
    ]);
    addEntries([
      { time: 1_700_000_060_000, ids: ['801'] },
      { time: 1_699_999_000_000, ids: ['802'] },
      { time: 1_699_999_800_000, ids: ['803'] },
    ]);

    // First mount only the new post and the old promoted post: must NOT trigger reached or divider.
    mountFollowingPage(['801', '802']);
    start(true);
    await settled();

    const cells1 = document.querySelectorAll<HTMLElement>('[data-testid="cellInnerDiv"]');
    expect(messages.some((m) => 'reached' in m)).toBe(false);
    expect(cells1[1]?.dataset.elevenTime).toBeUndefined();
    expect(cells1[1]?.dataset.elevenSeen).toBeUndefined();
    expect(cells1[1]?.dataset.elevenMarker).toBeUndefined();

    // Now mount a real seen post after the ad: divider walks past the ad and sits on 803, not 802.
    cleanup?.();
    cleanup = undefined;
    messages = [];
    mountFollowingPage(['801', '802', '803']);
    start(true);
    await settled();

    const cells2 = document.querySelectorAll<HTMLElement>('[data-testid="cellInnerDiv"]');
    expect(cells2[1]?.dataset.elevenMarker).toBeUndefined();
    expect(cells2[2]?.dataset.elevenMarker).toMatch(/^You’re caught up/);
    expect(messages.filter((m) => 'reached' in m)).toHaveLength(1);
  });
});

describe('catch-up on X’s new client', () => {
  const BOUNDARY = 1_700_000_000_000;
  let scope = new AbortController();
  let messages: CatchUpMessage[] = [];
  let routeCb: ((route: Route) => void) | undefined;
  let dataCb: (() => void) | undefined;
  let cleanup: (() => void) | undefined;
  let observerCb: IntersectionObserverCallback | undefined;
  let observed = new Set<Element>();

  function mountNewHome(
    selected: 'for-you' | 'following' | 'list-1',
    rows: HTMLElement[],
    includeListTab = false,
  ) {
    const tab = (name: string, active: boolean) =>
      h(
        'button',
        {
          role: 'tab',
          'data-pinned-timeline': name,
          'aria-selected': active ? 'true' : 'false',
          'aria-disabled': 'false',
        },
        name,
      );
    const tabs = [
      tab('for-you', selected === 'for-you'),
      tab('following', selected === 'following'),
      ...(includeListTab ? [tab('list-1', selected === 'list-1')] : []),
    ];
    const list = timeline(...rows);
    document.body.replaceChildren(h('div', { role: 'tablist' }, ...tabs), list);
    return { tabs, list };
  }

  const startNew = (dimSeen = false, initialRoute: Route = { name: 'home', path: '/home' }) => {
    const controller = new AbortController();
    const resolved = stateOn(
      catchUp,
      resolve({ features: { 'catch-up': { on: true, opts: { stop: true, dimSeen } } } }, [catchUp])
        .features['catch-up']!,
      'new',
    );
    const ctx: FeatureContext<{
      stop: { type: 'toggle'; default: true; label: string };
      dimSeen: { type: 'toggle'; default: false; label: string };
    }> = {
      options: resolved.options as { stop: boolean; dimSeen: boolean },
      signal: controller.signal,
      watch: (selector, cb) => watch(selector, cb, controller.signal),
      onRoute(cb) {
        routeCb = cb;
        cb(initialRoute);
      },
      onData(cb) {
        dataCb = cb;
      },
    };
    const stopFeature = catchUp.run?.(ctx) ?? undefined;
    cleanup = () => {
      controller.abort();
      stopFeature?.();
    };
  };

  beforeEach(() => {
    setXPage('new');
    document.documentElement.classList.add('eleven', 'eleven-catch-up');
    document.documentElement.dataset.elevenClient = 'new';
    document.documentElement.dataset.elevenRoute = 'home';
    scope = new AbortController();
    messages = [];
    routeCb = undefined;
    dataCb = undefined;
    cleanup = undefined;
    observerCb = undefined;
    observed = new Set();
    vi.stubGlobal(
      'IntersectionObserver',
      class {
        constructor(cb: IntersectionObserverCallback) {
          observerCb = cb;
        }
        observe(el: Element) {
          observed.add(el);
        }
        unobserve(el: Element) {
          observed.delete(el);
        }
        disconnect() {
          observed.clear();
        }
      },
    );
    receive<CatchUpMessage>(events.catchUp, (msg) => messages.push(msg), scope.signal);
    setFollowingOrder('recent');
  });

  afterEach(() => {
    cleanup?.();
    releaseAll('test');
    scope.abort();
    vi.unstubAllGlobals();
    setXPage('old');
    document.body.replaceChildren();
    document.documentElement.className = '';
    delete document.documentElement.dataset.elevenClient;
    delete document.documentElement.dataset.elevenRoute;
    (chrome.storage.local as unknown as { clear(): void }).clear();
  });

  it('supports dimSeen on the new client and leaves stop off there', () => {
    expect(catchUp.newClient).toEqual(['dimSeen']);
    expect(supports(catchUp, 'new')).toBe(true);
    expect(supports(catchUp, 'new', 'dimSeen')).toBe(true);
    expect(supports(catchUp, 'new', 'stop')).toBe(false);
    const state = resolve({ features: { 'catch-up': { on: true, opts: { dimSeen: true } } } }, [
      catchUp,
    ]).features['catch-up']!;
    expect(stateOn(catchUp, state, 'new')).toEqual({
      on: true,
      options: { stop: false, dimSeen: true },
    });
  });

  it('marks the first seen post, dims seen posts, and never sends stop messages on the new client', async () => {
    await chrome.storage.local.set({ catchUp: { seenUntil: BOUNDARY, lastRead: BOUNDARY } });
    addEntries([
      { time: BOUNDARY + 60_000, ids: ['1101'] },
      { time: BOUNDARY - 60_000, ids: ['1102'] },
      { time: BOUNDARY - 120_000, ids: ['1103'] },
    ]);
    const p1 = newPost('1101', { handle: 'ada' });
    const p2 = newPost('1102', { handle: 'bob' });
    const p3 = newPost('1103', { handle: 'cora' });
    mountNewHome('following', [rowAt(0, p1), rowAt(1, p2), rowAt(2, p3)]);

    startNew(true);
    await settled();

    expect(p1.dataset.elevenSeen).toBeUndefined();
    expect(p1.dataset.elevenMarker).toBeUndefined();
    expect(p2.dataset.elevenSeen).toBe('');
    expect(p2.dataset.elevenMarker).toMatch(/^You’re caught up · last visit /);
    expect(p3.dataset.elevenSeen).toBe('');
    expect(p3.dataset.elevenMarker).toBeUndefined();
    // stop is unsupported on the new client so no page-script stop messages are ever sent.
    expect(messages).toEqual([]);
    // early.ts reserves the marker height for remounts.
    const early = document.querySelector<HTMLStyleElement>('#eleven-early');
    expect(early?.sheet?.cssRules).toHaveLength(1);
    expect((early?.sheet?.cssRules[0] as CSSStyleRule | undefined)?.selectorText).toContain(
      '/bob/status/1102',
    );
  });

  it('places the divider on the first post of a multi-post conversation row and dims both', async () => {
    await chrome.storage.local.set({ catchUp: { seenUntil: BOUNDARY, lastRead: BOUNDARY } });
    addEntries([
      { time: BOUNDARY + 60_000, ids: ['1201'] },
      // A home-conversation entry gives both posts the conversation's newest time.
      { time: BOUNDARY - 30_000, ids: ['1202', '1203'] },
      { time: BOUNDARY - 90_000, ids: ['1204'] },
    ]);
    const p1 = newPost('1201', { handle: 'ada' });
    const convParent = newPost('1202', { handle: 'bob' });
    const convReply = newPost('1203', { handle: 'cora' });
    const p4 = newPost('1204', { handle: 'dan' });
    mountNewHome('following', [rowAt(0, p1), rowAt(1, convParent, convReply), rowAt(2, p4)]);

    startNew(true);
    await settled();

    expect(convParent.dataset.elevenSeen).toBe('');
    expect(convParent.dataset.elevenMarker).toMatch(/^You’re caught up/);
    expect(convReply.dataset.elevenSeen).toBe('');
    expect(convReply.dataset.elevenMarker).toBeUndefined();
    expect(p4.dataset.elevenSeen).toBe('');
    expect(p4.dataset.elevenMarker).toBeUndefined();
  });

  it('saves what the reader looked at via IntersectionObserver and updates storage', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const t1 = BOUNDARY + 120_000;
    const t2 = BOUNDARY + 60_000;
    addEntries([
      { time: t1, ids: ['1301'] },
      { time: t2, ids: ['1302'] },
    ]);
    const p1 = newPost('1301', { handle: 'ada' });
    const p2 = newPost('1302', { handle: 'bob' });
    mountNewHome('following', [rowAt(0, p1), rowAt(1, p2)]);

    startNew(false);
    await vi.advanceTimersByTimeAsync(0);
    expect(observed.has(p1)).toBe(true);
    expect(observed.has(p2)).toBe(true);

    // Below threshold: not counted.
    observerCb?.(
      [
        {
          target: p1,
          intersectionRatio: 0.2,
          intersectionRect: { height: 50 },
        } as unknown as IntersectionObserverEntry,
      ],
      {} as IntersectionObserver,
    );
    await vi.advanceTimersByTimeAsync(2500);
    expect((await chrome.storage.local.get('catchUp')).catchUp).toBeUndefined();

    // Above 0.6 ratio: counted and saved after debounce.
    observerCb?.(
      [
        {
          target: p1,
          intersectionRatio: 0.75,
          intersectionRect: { height: 200 },
        } as unknown as IntersectionObserverEntry,
      ],
      {} as IntersectionObserver,
    );
    await vi.advanceTimersByTimeAsync(2100);
    const saved = (await chrome.storage.local.get('catchUp')).catchUp as {
      seenUntil: number;
      lastRead: number;
    };
    expect(saved.seenUntil).toBe(t1);
    expect(saved.lastRead).toBeGreaterThan(0);
    vi.useRealTimers();
  });

  it('does nothing in For you, Popular order, or on a pinned list, and clears on tab switch', async () => {
    await chrome.storage.local.set({ catchUp: { seenUntil: BOUNDARY, lastRead: BOUNDARY } });
    addEntries([
      { time: BOUNDARY + 60_000, ids: ['1401'] },
      { time: BOUNDARY - 60_000, ids: ['1402'] },
    ]);
    const p1 = newPost('1401', { handle: 'ada' });
    const p2 = newPost('1402', { handle: 'bob' });
    const { tabs } = mountNewHome('following', [rowAt(0, p1), rowAt(1, p2)], true);
    const [forYou, following, pinnedList] = tabs;
    if (!forYou || !following || !pinnedList) throw new Error('missing tabs');

    startNew(true);
    await settled();
    expect(p2.dataset.elevenMarker).toMatch(/^You’re caught up/);
    expect(document.querySelector('#eleven-early')).not.toBeNull();

    // Switch to For you: everything clears, early rule removed, IntersectionObserver ignores.
    following.setAttribute('aria-selected', 'false');
    forYou.setAttribute('aria-selected', 'true');
    await settled();
    expect(p2.dataset.elevenMarker).toBeUndefined();
    expect(p2.dataset.elevenSeen).toBeUndefined();
    expect(p1.dataset.elevenTime).toBeUndefined();
    expect(observed.size).toBe(0);
    expect(document.querySelector('#eleven-early')).toBeNull();
    // Even a stray IntersectionObserver entry while off Following must not save.
    observerCb?.(
      [
        {
          target: p1,
          intersectionRatio: 1,
          intersectionRect: { height: 300 },
        } as unknown as IntersectionObserverEntry,
      ],
      {} as IntersectionObserver,
    );
    expect(
      ((await chrome.storage.local.get('catchUp')).catchUp as { seenUntil?: number } | undefined)
        ?.seenUntil,
    ).toBe(BOUNDARY);

    // Switch to pinned list: still nothing.
    forYou.setAttribute('aria-selected', 'false');
    pinnedList.setAttribute('aria-selected', 'true');
    await settled();
    expect(p2.dataset.elevenMarker).toBeUndefined();
    expect(p2.dataset.elevenSeen).toBeUndefined();

    // Switch back to Following (Recent): divider and dimming return.
    pinnedList.setAttribute('aria-selected', 'false');
    following.setAttribute('aria-selected', 'true');
    await settled();
    expect(p2.dataset.elevenMarker).toMatch(/^You’re caught up/);
    expect(p2.dataset.elevenSeen).toBe('');

    // Switch Following to Popular: everything clears.
    setFollowingOrder('popular');
    dataCb?.();
    expect(p2.dataset.elevenMarker).toBeUndefined();
    expect(p2.dataset.elevenSeen).toBeUndefined();
    expect(document.querySelector('#eleven-early')).toBeNull();

    // Back to Recent: returns.
    setFollowingOrder('recent');
    dataCb?.();
    expect(p2.dataset.elevenMarker).toMatch(/^You’re caught up/);
  });

  it('never marks, dims, or counts an ad (by data or by new-client DOM)', async () => {
    await chrome.storage.local.set({ catchUp: { seenUntil: BOUNDARY, lastRead: BOUNDARY } });
    addTweets([
      { id: '1501', authorId: '1', handle: 'ada', text: 'new' },
      { id: '1502', authorId: '2', handle: 'promo1', text: 'ad by data', promoted: true },
      { id: '1503', authorId: '3', handle: 'promo2', text: 'ad by dom only' },
      { id: '1504', authorId: '4', handle: 'bob', text: 'seen' },
    ]);
    addEntries([
      { time: BOUNDARY + 60_000, ids: ['1501'] },
      { time: BOUNDARY - 30_000, ids: ['1502'] },
      { time: BOUNDARY - 40_000, ids: ['1503'] },
      { time: BOUNDARY - 60_000, ids: ['1504'] },
    ]);
    const pNew = newPost('1501', { handle: 'ada' });
    const adByData = newPost('1502', { handle: 'promo1' });
    const adByDom = newPost('1503', { handle: 'promo2', ad: true });
    const pSeen = newPost('1504', { handle: 'bob' });
    mountNewHome('following', [
      rowAt(0, pNew),
      rowAt(1, adByData),
      rowAt(2, adByDom),
      rowAt(3, pSeen),
    ]);

    startNew(true);
    await settled();

    for (const ad of [adByData, adByDom]) {
      expect(ad.dataset.elevenTime).toBeUndefined();
      expect(ad.dataset.elevenSeen).toBeUndefined();
      expect(ad.dataset.elevenMarker).toBeUndefined();
      expect(observed.has(ad)).toBe(false);
    }
    // Divider walks past both ads and sits on the first real seen post.
    expect(pSeen.dataset.elevenSeen).toBe('');
    expect(pSeen.dataset.elevenMarker).toMatch(/^You’re caught up/);
  });

  it('remembers the divider across virtualized unmounts and remounts, and clears it on route change', async () => {
    await chrome.storage.local.set({ catchUp: { seenUntil: BOUNDARY, lastRead: BOUNDARY } });
    addEntries([
      { time: BOUNDARY + 60_000, ids: ['1601'] },
      { time: BOUNDARY - 60_000, ids: ['1602'] },
      { time: BOUNDARY - 120_000, ids: ['1603'] },
    ]);
    const r0 = rowAt(0, newPost('1601', { handle: 'ada' }));
    const p2 = newPost('1602', { handle: 'bob' });
    const r1 = rowAt(1, p2);
    const r2 = rowAt(2, newPost('1603', { handle: 'cora' }));
    const { list } = mountNewHome('following', [r0, r1, r2]);

    startNew(true);
    await settled();
    expect(p2.dataset.elevenMarker).toMatch(/^You’re caught up/);

    // New post above unmounts as reader scrolls down: divider stays on p2.
    r0.remove();
    dataCb?.();
    expect(p2.dataset.elevenMarker).toMatch(/^You’re caught up/);

    // p2 also unmounts, then remounts before r0 (scrolling back up): divider is restored immediately.
    r1.remove();
    await settled();
    const p2Again = newPost('1602', { handle: 'bob' });
    list.prepend(rowAt(1, p2Again));
    await settled();
    expect(p2Again.dataset.elevenMarker).toMatch(/^You’re caught up/);
    expect(p2Again.dataset.elevenMet).toBe('');

    // Leaving Home clears the early rule and forgets the visit's marker.
    routeCb?.({ name: 'status', path: '/bob/status/1602' });
    expect(document.querySelector('#eleven-early')).toBeNull();
    expect(p2Again.dataset.elevenMarker).toBeUndefined();
  });

  it('draws the divider on ::before while sharing the post with labels, folds, hides, and repost links', async () => {
    const coreCss = readFileSync('src/core/core.css', 'utf8');
    const catchUpCss = readFileSync('src/features/catch-up/style.css', 'utf8');
    const repostsCss = readFileSync('src/features/reposts/style.css', 'utf8');
    const style = h('style', {}, `${coreCss}\n${catchUpCss}\n${repostsCss}`);
    document.head.append(style);
    document.documentElement.classList.add('eleven-catch-up--dim-seen', 'eleven-reposts');

    const plain = newPost('1701', { handle: 'ada' });
    const labelled = newPost('1702', { handle: 'bob', repostedBy: 'Ann' });
    const collapsed = newPost('1703', { handle: 'cora' });
    const hidden = newPost('1704', { handle: 'dan' });
    document.body.append(timeline(row(plain), row(labelled), row(collapsed), row(hidden)));

    for (const el of [plain, labelled, collapsed, hidden]) {
      el.dataset.elevenSeen = '';
      el.dataset.elevenMarker = 'You’re caught up · last visit 3h ago';
    }
    treat(labelled, 'test', 'label', 'unverified account', '1702');
    treat(collapsed, 'test', 'collapse', '@cora · flagged · show', '1703');
    treat(hidden, 'test', 'hide', '@dan · hidden · show', '1704');
    await settled();

    // Plain + marker: padding-top adds --eleven-marker-height; children dimmed when dimSeen is on.
    expect(getComputedStyle(plain).paddingTop.replace(/\s+/g, '')).toBe(
      'calc(var(--spacing-vertical,12px)+var(--eleven-marker-height))',
    );
    expect(getComputedStyle(plain.children[1] as Element).opacity).toBe('0.55');

    // Labelled + marker: padding-top adds both marker and label strip heights.
    expect(getComputedStyle(labelled).paddingTop.replace(/\s+/g, '')).toBe(
      'calc(var(--spacing-vertical,12px)+var(--eleven-marker-height)+var(--eleven-tag-height))',
    );

    // Collapsed + marker: top padding holds the 42px divider above the 41px collapsed line.
    expect(getComputedStyle(collapsed).paddingTop).toBe('var(--eleven-marker-height)');
    expect(getComputedStyle(collapsed).borderBottomWidth).toBe('0px');
    expect(getComputedStyle(collapsed.children[1] as Element).display).toBe('none');
    // Opening the collapsed post restores full post layout under the divider.
    collapsed.click();
    expect(getComputedStyle(collapsed).paddingTop.replace(/\s+/g, '')).toBe(
      'calc(var(--spacing-vertical,12px)+var(--eleven-marker-height))',
    );

    // Hidden + marker: post box stays visible at the divider's 42px height while its content stays hidden.
    expect(getComputedStyle(hidden).display).toBe('block');
    expect(getComputedStyle(hidden).height).toBe('var(--eleven-marker-height)');
    expect(getComputedStyle(hidden).pointerEvents).toBe('none');
    expect(getComputedStyle(hidden.children[1] as Element).display).toBe('none');

    // Labelled repost + marker: clicking the 42px divider does not open the repost menu,
    // while clicking the 28px label strip right below it (y = 42..70) does.
    vi.stubGlobal('matchMedia', () => ({ matches: false }));
    addTweets([
      { id: '1702', authorId: '2', handle: 'bob', text: 'hi' },
      { id: '1799', authorId: '99', handle: 'Ann', repostOf: '1702', text: '' },
    ]);
    labelled.getBoundingClientRect = () => new DOMRect(0, 100, 600, 220);
    const tab = h('button', {
      role: 'tab',
      'data-pinned-timeline': 'following',
      'aria-selected': 'true',
    });
    document.body.prepend(tab);
    const repostController = new AbortController();
    const stopReposts = reposts.run?.({
      options: { reposts: 'show', quotes: 'show' },
      signal: repostController.signal,
      watch: (selector, cb) => watch(selector, cb, repostController.signal),
      onRoute: (cb) => cb({ name: 'home', path: '/home' }),
      onData: () => {},
    });
    expect(labelled.dataset.elevenReposts).toBe('Reposts from @Ann');

    // Click inside the Catch-up divider (y = 120 -> offset 20 < 42): menu must not open.
    labelled.dispatchEvent(
      new MouseEvent('click', { bubbles: true, cancelable: true, clientX: 500, clientY: 120 }),
    );
    expect(document.getElementById('eleven-menu-host')).toBeNull();

    // Click inside the label strip below the divider (y = 155 -> offset 55 in 42..70): opens menu.
    labelled.dispatchEvent(
      new MouseEvent('click', { bubbles: true, cancelable: true, clientX: 500, clientY: 155 }),
    );
    expect(document.getElementById('eleven-menu-host')).not.toBeNull();
    document.getElementById('eleven-menu-host')?.remove();

    // Unlabelled repost + marker: padding-top is 54px (12 + 42), so clicking the 42px divider
    // does not open the menu while clicking the reposted line (54..70) does.
    const repost = newPost('1705', { handle: 'eva', repostedBy: 'Ann' });
    repost.dataset.elevenMarker = 'You’re caught up · last visit 3h ago';
    addTweets([
      { id: '1705', authorId: '5', handle: 'eva', text: 'hi' },
      { id: '1798', authorId: '99', handle: 'Ann', repostOf: '1705', text: '' },
    ]);
    document.body.append(timeline(row(repost)));
    await settled();
    expect(repost.dataset.elevenReposts).toBe('Reposts from @Ann');
    repost.getBoundingClientRect = () => new DOMRect(0, 100, 600, 220);
    repost.style.paddingTop = '54px';
    repost.style.paddingRight = '16px';
    repost.dispatchEvent(
      new MouseEvent('click', { bubbles: true, cancelable: true, clientX: 500, clientY: 120 }),
    );
    expect(document.getElementById('eleven-menu-host')).toBeNull();
    repost.dispatchEvent(
      new MouseEvent('click', { bubbles: true, cancelable: true, clientX: 500, clientY: 160 }),
    );
    expect(document.getElementById('eleven-menu-host')).not.toBeNull();

    repostController.abort();
    stopReposts?.();
    style.remove();
  });
});
