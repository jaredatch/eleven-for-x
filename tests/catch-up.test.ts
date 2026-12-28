import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type CatchUpMessage, events, receive, send } from '../src/core/bridge.ts';
import { clearAside, release, releaseAll, setAside, treat } from '../src/core/collapse.ts';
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

  it('keeps old-client marking per cell within its own siblings and leaves marked cells alone when later cells mount', async () => {
    await chrome.storage.local.set({
      catchUp: { seenUntil: 1_700_000_000_000, lastRead: 1_700_000_000_000 },
    });
    addEntries([
      { time: 1_700_000_060_000, ids: ['901'] },
      { time: 1_699_999_900_000, ids: ['902'] },
      { time: 1_699_999_800_000, ids: ['903'] },
      { time: 1_699_999_700_000, ids: ['904'] },
    ]);
    // Two separate containers: a new post at the end of container A must not mark the first cell
    // of container B across containers.
    document.body.innerHTML = `
      <div data-testid="primaryColumn">
        <nav><div role="tablist">
          <div><div role="tab" aria-selected="false">For you</div></div>
          <div><div role="tab" aria-selected="true">Following</div></div>
        </div></nav>
        <div id="list-a">
          <div data-testid="cellInnerDiv"><article data-testid="tweet"><a href="/alice/status/901"><time></time></a></article></div>
        </div>
        <div id="list-b">
          <div data-testid="cellInnerDiv"><article data-testid="tweet"><a href="/bob/status/902"><time></time></a></article></div>
        </div>
      </div>`;

    const controller = new AbortController();
    const stopFeature = catchUp.run?.({
      options: { stop: true, dimSeen: false },
      signal: controller.signal,
      watch: (selector, cb) => watch(selector, cb, controller.signal),
      onRoute(cb) {
        routeCb = cb;
        cb({ name: 'home', path: '/home' });
      },
      onData(cb) {
        dataCb = cb;
      },
    });
    cleanup = () => {
      controller.abort();
      stopFeature?.();
    };
    await settled();

    const listA = document.getElementById('list-a') as HTMLElement;
    const listB = document.getElementById('list-b') as HTMLElement;
    expect(
      listB.querySelector<HTMLElement>('[data-testid="cellInnerDiv"]')?.dataset.elevenMarker,
    ).toBeUndefined();

    // Now add a seen cell right after 901 inside list-a: it gets the divider.
    const seenCell = h(
      'div',
      { 'data-testid': 'cellInnerDiv' },
      h('article', { 'data-testid': 'tweet' }, h('a', { href: '/cora/status/903' }, h('time'))),
    );
    listA.append(seenCell);
    await settled();
    expect(seenCell.dataset.elevenMarker).toMatch(/^You’re caught up/);

    // Removing the new post above and mounting a later cell does not re-scan and strip seenCell's divider.
    listA.firstElementChild?.remove();
    const laterCell = h(
      'div',
      { 'data-testid': 'cellInnerDiv' },
      h('article', { 'data-testid': 'tweet' }, h('a', { href: '/dan/status/904' }, h('time'))),
    );
    listA.append(laterCell);
    await settled();
    expect(seenCell.dataset.elevenMarker).toMatch(/^You’re caught up/);
    expect(laterCell.dataset.elevenMarker).toBeUndefined();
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

    // Hidden posts never carry the divider on the new client: core.css keeps display: none.
    expect(getComputedStyle(hidden).display).toBe('none');

    // Sturdy ::before positioning/bounding on the new client.
    expect(getComputedStyle(plain).position).toBe('relative');
    expect(getComputedStyle(plain).isolation).toBe('isolate');
    expect(catchUpCss).toContain('min-height: 0;');
    expect(catchUpCss).toContain('max-height: var(--eleven-marker-height);');

    // Labelled repost + marker: clicking the 42px divider does not open the repost menu,
    // while clicking the 24px label line right below it (y = 42..66) does.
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

  it('draws at most one divider across mixed transitions and timelines, survives remounts, and follows time changes', async () => {
    await chrome.storage.local.set({ catchUp: { seenUntil: BOUNDARY, lastRead: BOUNDARY } });
    // Two transitions in one list: [120, 90, 110, 80] around boundary 100.
    addEntries([
      { time: BOUNDARY + 20_000, ids: ['1801'] },
      { time: BOUNDARY - 10_000, ids: ['1802'] },
      { time: BOUNDARY + 10_000, ids: ['1803'] },
      { time: BOUNDARY - 20_000, ids: ['1804'] },
    ]);
    const p120 = newPost('1801', { handle: 'u1' });
    const p90 = newPost('1802', { handle: 'u2' });
    const p110 = newPost('1803', { handle: 'u3' });
    const p80 = newPost('1804', { handle: 'u4' });
    const r0 = rowAt(0, p120);
    const r1 = rowAt(1, p90);
    const r2 = rowAt(2, p110);
    const r3 = rowAt(3, p80);
    const { list } = mountNewHome('following', [r0, r1, r2, r3]);

    startNew(true);
    await settled();

    const earlySelectors = () =>
      [...(document.querySelector<HTMLStyleElement>('#eleven-early')?.sheet?.cssRules ?? [])].map(
        (rule) => (rule as CSSStyleRule).selectorText,
      );

    // Only the first transition (90) gets the divider and the early rule — never 80.
    expect(document.querySelectorAll('[data-eleven-marker]')).toHaveLength(1);
    expect(p90.dataset.elevenMarker).toMatch(/^You’re caught up/);
    expect(p80.dataset.elevenMarker).toBeUndefined();
    expect(earlySelectors()).toEqual([
      'html.eleven [role="article"][data-href="/u2/status/1802"]:not([data-eleven-met])',
    ]);

    // When 120 unmounts, 90 stays marked and 80 stays unmarked.
    r0.remove();
    dataCb?.();
    expect(p90.dataset.elevenMarker).toMatch(/^You’re caught up/);
    expect(p80.dataset.elevenMarker).toBeUndefined();

    // When 90 also unmounts, 80 must NOT steal the divider and 90 keeps its early rule.
    r1.remove();
    dataCb?.();
    expect(document.querySelectorAll('[data-eleven-marker]')).toHaveLength(0);
    expect(p80.dataset.elevenMarker).toBeUndefined();
    expect(earlySelectors()).toEqual([
      'html.eleven [role="article"][data-href="/u2/status/1802"]:not([data-eleven-met])',
    ]);

    // Remounting 80 leaves it unmarked; remounting 90 restores its divider immediately.
    r3.remove();
    const p80Again = newPost('1804', { handle: 'u4' });
    list.append(rowAt(3, p80Again));
    await settled();
    expect(p80Again.dataset.elevenMarker).toBeUndefined();

    const p90Again = newPost('1802', { handle: 'u2' });
    list.prepend(rowAt(1, p90Again));
    await settled();
    expect(p90Again.dataset.elevenMarker).toMatch(/^You’re caught up/);
    expect(p80Again.dataset.elevenMarker).toBeUndefined();

    // If 90's time rises above the boundary while 90 is unmounted, the divider still moves cleanly
    // to 80 and the early rule switches to 80.
    p90Again.closest('li')?.remove();
    addEntries([{ time: BOUNDARY + 30_000, ids: ['1802'] }]);
    dataCb?.();
    expect(document.querySelectorAll('[data-eleven-marker]')).toHaveLength(1);
    expect(p80Again.dataset.elevenMarker).toMatch(/^You’re caught up/);
    expect(earlySelectors()).toEqual([
      'html.eleven [role="article"][data-href="/u4/status/1804"]:not([data-eleven-met])',
    ]);

    // If 110's time drops below the boundary while mounted above 80, 80 is no longer first seen
    // and loses the divider (with no remaining new -> seen transition).
    addEntries([{ time: BOUNDARY - 5_000, ids: ['1803'] }]);
    dataCb?.();
    expect(document.querySelectorAll('[data-eleven-marker]')).toHaveLength(0);
    expect(p80Again.dataset.elevenMarker).toBeUndefined();
    expect(earlySelectors()).toEqual([]);

    // Restore 110 above boundary and mount a second timeline: still at most one divider across the page.
    addEntries([
      { time: BOUNDARY + 10_000, ids: ['1803'] },
      { time: BOUNDARY + 40_000, ids: ['1805'] },
      { time: BOUNDARY - 5_000, ids: ['1806'] },
    ]);
    const otherList = timeline(
      rowAt(0, newPost('1805', { handle: 'u5' })),
      rowAt(1, newPost('1806', { handle: 'u6' })),
    );
    document.body.append(otherList);
    dataCb?.();
    await settled();
    expect(document.querySelectorAll('[data-eleven-marker]')).toHaveLength(1);
    expect(p80Again.dataset.elevenMarker).toMatch(/^You’re caught up/);
  });

  it('never marks a hidden post on the new client and moves the divider to the next visible seen post', async () => {
    await chrome.storage.local.set({ catchUp: { seenUntil: BOUNDARY, lastRead: BOUNDARY } });
    addEntries([
      { time: BOUNDARY + 60_000, ids: ['1901'] },
      { time: BOUNDARY - 10_000, ids: ['1902'] },
      { time: BOUNDARY - 20_000, ids: ['1903'] },
      { time: BOUNDARY - 30_000, ids: ['1904'] },
    ]);
    const pNew = newPost('1901', { handle: 'ada' });
    const pHidden1 = newPost('1902', { handle: 'bob' });
    const pHidden2 = newPost('1903', { handle: 'cora' });
    const pVisible = newPost('1904', { handle: 'dan' });
    // Hide the first two seen posts before Catch-up starts.
    treat(pHidden1, 'test', 'hide', '@bob · hidden · show', '1902');
    treat(pHidden2, 'test', 'hide', '@cora · hidden · show', '1903');
    const r0 = rowAt(0, pNew);
    mountNewHome('following', [r0, rowAt(1, pHidden1), rowAt(2, pHidden2), rowAt(3, pVisible)]);

    startNew(true);
    await settled();

    expect(pHidden1.dataset.elevenMarker).toBeUndefined();
    expect(pHidden2.dataset.elevenMarker).toBeUndefined();
    expect(pVisible.dataset.elevenMarker).toMatch(/^You’re caught up/);
    expect(document.querySelectorAll('[data-eleven-marker]')).toHaveLength(1);

    // Releasing pHidden1's hide moves the divider up to pHidden1 automatically.
    release(pHidden1, 'test');
    await settled();
    expect(pHidden1.dataset.elevenMarker).toMatch(/^You’re caught up/);
    expect(pVisible.dataset.elevenMarker).toBeUndefined();

    // Even after pNew unmounts above, hiding pHidden1 again hands the divider to pVisible
    // (skipping pHidden2, which is still hidden).
    r0.remove();
    treat(pHidden1, 'other', 'hide', '@bob · hidden · show', '1902');
    await settled();
    expect(pHidden1.dataset.elevenMarker).toBeUndefined();
    expect(pHidden2.dataset.elevenMarker).toBeUndefined();
    expect(pVisible.dataset.elevenMarker).toMatch(/^You’re caught up/);
    releaseAll('other');
  });
});

describe.each(['old', 'new'] as const)(
  'catch-up visibility and late-ad checks on the %s client',
  (client) => {
    const BOUNDARY = 1_700_000_000_000;
    const prefix = client === 'old' ? '3' : '4';
    const tid = (n: number) => `${prefix}${n}`;
    let observerCb: IntersectionObserverCallback | undefined;
    let onDataCb: (() => void) | undefined;
    let cleanup: (() => void) | undefined;

    const mountPage = (ids: string[]) => {
      if (client === 'old') {
        mountFollowingPage(ids);
        return [...document.querySelectorAll<HTMLElement>('[data-testid="cellInnerDiv"]')];
      }
      const posts = ids.map((id, i) => newPost(id, { handle: `u${i}` }));
      document.body.replaceChildren(
        h(
          'div',
          { role: 'tablist' },
          h('button', { role: 'tab', 'data-pinned-timeline': 'for-you', 'aria-selected': 'false' }),
          h('button', {
            role: 'tab',
            'data-pinned-timeline': 'following',
            'aria-selected': 'true',
          }),
        ),
        timeline(...posts.map((el, i) => rowAt(i, el))),
      );
      return posts;
    };

    const startClient = () => {
      const controller = new AbortController();
      const stopFeature = catchUp.run?.({
        options: { stop: client === 'old', dimSeen: false },
        signal: controller.signal,
        watch: (selector, cb) => watch(selector, cb, controller.signal),
        onRoute: (cb) => cb({ name: 'home', path: '/home' }),
        onData: (cb) => {
          onDataCb = cb;
        },
      });
      cleanup = () => {
        controller.abort();
        stopFeature?.();
      };
    };

    const intersect = (target: Element, ratio = 1, height = 300) =>
      observerCb?.(
        [
          {
            target,
            intersectionRatio: ratio,
            intersectionRect: { height },
          } as unknown as IntersectionObserverEntry,
        ],
        {} as IntersectionObserver,
      );

    beforeEach(() => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      setXPage(client);
      if (client === 'new') document.documentElement.dataset.elevenClient = 'new';
      setFollowingOrder('recent');
      observerCb = undefined;
      cleanup = undefined;
      vi.stubGlobal(
        'IntersectionObserver',
        class {
          constructor(cb: IntersectionObserverCallback) {
            observerCb = cb;
          }
          observe() {}
          unobserve() {}
          disconnect() {}
        },
      );
    });

    afterEach(() => {
      cleanup?.();
      releaseAll('test');
      vi.useRealTimers();
      vi.unstubAllGlobals();
      setXPage('old');
      document.body.replaceChildren();
      delete document.documentElement.dataset.elevenSettings;
      delete document.documentElement.dataset.elevenClient;
      (chrome.storage.local as unknown as { clear(): void }).clear();
    });

    it('does not count posts while settings are open, and counts already-on-screen posts once settings close', async () => {
      const t1 = BOUNDARY + 60_000;
      const t2 = BOUNDARY + 30_000;
      addEntries([
        { time: t1, ids: [tid(2001)] },
        { time: t2, ids: [tid(2002)] },
      ]);
      const [p1, p2] = mountPage([tid(2001), tid(2002)]);
      if (!p1 || !p2) throw new Error('missing posts');

      // Settings are open over Following when Catch-up starts.
      document.documentElement.dataset.elevenSettings = '';
      startClient();
      await vi.advanceTimersByTimeAsync(0);

      // Both posts are on screen underneath the settings view: nothing counts yet.
      intersect(p1, 0.9, 300);
      intersect(p2, 0.2, 50); // Not mostly on screen.
      await vi.advanceTimersByTimeAsync(2500);
      expect((await chrome.storage.local.get('catchUp')).catchUp).toBeUndefined();

      // Closing settings counts p1 immediately without any new IntersectionObserver event.
      delete document.documentElement.dataset.elevenSettings;
      await vi.advanceTimersByTimeAsync(2500);
      const saved = (await chrome.storage.local.get('catchUp')).catchUp as {
        seenUntil: number;
        lastRead: number;
      };
      expect(saved.seenUntil).toBe(t1);
      expect(saved.lastRead).toBeGreaterThan(0);
    });

    it('does not count collapsed, hidden, or set-aside posts until their content is shown, while labelled posts count', async () => {
      const tCollapsed = BOUNDARY + 90_000;
      const tHidden = BOUNDARY + 80_000;
      const tAside = BOUNDARY + 70_000;
      const tLabelled = BOUNDARY + 60_000;
      const ids = [2101, 2102, 2103, 2104].map(tid);
      addEntries([
        { time: tCollapsed, ids: [ids[0]!] },
        { time: tHidden, ids: [ids[1]!] },
        { time: tAside, ids: [ids[2]!] },
        { time: tLabelled, ids: [ids[3]!] },
      ]);
      const [pCollapsed, pHidden, pAside, pLabelled] = mountPage(ids);
      if (!pCollapsed || !pHidden || !pAside || !pLabelled) throw new Error('missing posts');

      treat(pCollapsed, 'test', 'collapse', '@u0 · flagged · show', ids[0]!);
      treat(pHidden, 'test', 'hide', '@u1 · hidden · show', ids[1]!);
      setAside(pAside, 'test', ids[2]!);
      treat(pLabelled, 'test', 'label', 'unverified account', ids[3]!);

      startClient();
      await vi.advanceTimersByTimeAsync(0);

      // Collapsed, hidden, and set-aside posts do not count even when fully intersecting.
      intersect(pCollapsed, 1, 41);
      intersect(pHidden, 1, 1);
      intersect(pAside, 1, 1);
      await vi.advanceTimersByTimeAsync(2500);
      expect((await chrome.storage.local.get('catchUp')).catchUp).toBeUndefined();

      // Labelled post's content is showing, so it DOES count.
      intersect(pLabelled, 0.8, 300);
      await vi.advanceTimersByTimeAsync(2500);
      expect(
        ((await chrome.storage.local.get('catchUp')).catchUp as { seenUntil: number }).seenUntil,
      ).toBe(tLabelled);

      // Clearing aside counts pAside without another intersection event.
      clearAside(pAside, 'test');
      await vi.advanceTimersByTimeAsync(2500);
      expect(
        ((await chrome.storage.local.get('catchUp')).catchUp as { seenUntil: number }).seenUntil,
      ).toBe(tAside);

      // Unhiding pHidden counts it without another intersection event.
      release(pHidden, 'test');
      await vi.advanceTimersByTimeAsync(2500);
      expect(
        ((await chrome.storage.local.get('catchUp')).catchUp as { seenUntil: number }).seenUntil,
      ).toBe(tHidden);

      // Opening pCollapsed counts it without another intersection event.
      pCollapsed.click();
      await vi.advanceTimersByTimeAsync(2500);
      expect(
        ((await chrome.storage.local.get('catchUp')).catchUp as { seenUntil: number }).seenUntil,
      ).toBe(tCollapsed);

      // A collapsed post that scrolled off screen before being opened does NOT count on open.
      const idOffscreen = tid(2105);
      addEntries([{ time: BOUNDARY + 120_000, ids: [idOffscreen] }]);
      const [pOff] = mountPage([idOffscreen]);
      if (!pOff) throw new Error('missing post');
      treat(pOff, 'test', 'collapse', '@u0 · flagged · show', idOffscreen);
      await vi.advanceTimersByTimeAsync(0);
      intersect(pOff, 1, 41);
      intersect(pOff, 0, 0); // Scrolled off screen.
      pOff.click();
      await vi.advanceTimersByTimeAsync(2500);
      expect(
        ((await chrome.storage.local.get('catchUp')).catchUp as { seenUntil: number }).seenUntil,
      ).toBe(tCollapsed);
    });

    it('never counts a post identified as an ad after mount (from data or new-client markup)', async () => {
      const idData = tid(2201);
      const idDom = tid(2202);
      addEntries([
        { time: BOUNDARY + 90_000, ids: [idData] },
        { time: BOUNDARY + 80_000, ids: [idDom] },
      ]);
      // Neither post is marked as an ad when mounted.
      addTweets([
        { id: idData, authorId: '1', handle: 'u0', text: 'looks normal at mount' },
        { id: idDom, authorId: '2', handle: 'u1', text: 'looks normal at mount' },
      ]);
      const [pData, pDom] = mountPage([idData, idDom]);
      if (!pData || !pDom) throw new Error('missing posts');

      startClient();
      await vi.advanceTimersByTimeAsync(0);
      expect(pData.dataset.elevenTime).toBe(String(BOUNDARY + 90_000));
      expect(pDom.dataset.elevenTime).toBe(String(BOUNDARY + 80_000));

      // Promoted flag arrives late in X's data before intersection is counted.
      addTweets([{ id: idData, authorId: '1', handle: 'u0', text: 'ad', promoted: true }]);
      intersect(pData, 1, 300);

      // On the new client, also test a promoted marker added to the DOM after mount.
      if (client === 'new') {
        pDom.append(h('a', { id: 'late-promoted', href: '/u1' }, 'Ad'));
        intersect(pDom, 1, 300);
      }

      await vi.advanceTimersByTimeAsync(2500);
      expect((await chrome.storage.local.get('catchUp')).catchUp).toBeUndefined();
      expect(pData.dataset.elevenTime).toBeUndefined();
      if (client === 'new') expect(pDom.dataset.elevenTime).toBeUndefined();
    });

    if (client === 'old') {
      it('stands down immediately on a Popular sort-menu pick until a fresh Recent first page arrives', async () => {
        const catchUpMessages: CatchUpMessage[] = [];
        const sub = new AbortController();
        receive<CatchUpMessage>(events.catchUp, (msg) => catchUpMessages.push(msg), sub.signal);
        try {
          const idNew = tid(2301);
          const idOld = tid(2302);
          const idLater = tid(2303);
          const tNew = BOUNDARY + 120_000;
          const tOld = BOUNDARY - 60_000;
          const tLater = BOUNDARY + 240_000;
          await chrome.storage.local.set({
            catchUp: { seenUntil: BOUNDARY, lastRead: BOUNDARY },
          });
          addEntries([
            { time: tNew, ids: [idNew] },
            { time: tOld, ids: [idOld] },
            { time: tLater, ids: [idLater] },
          ]);
          const [pNew, pOld, pLater] = mountPage([idNew, idOld, idLater]);
          if (!pNew || !pOld || !pLater) throw new Error('missing posts');

          startClient();
          await vi.advanceTimersByTimeAsync(0);
          expect(pOld.dataset.elevenMarker).toContain('You’re caught up');
          expect(catchUpMessages).toContainEqual({ reading: true });

          // Reader picks Popular in X's menu (no refetch yet): Catch-up stands down immediately.
          send(events.followingOverride, true);
          expect(catchUpMessages.at(-1)).toEqual({ reading: false });
          expect(pNew.dataset.elevenTime).toBeUndefined();
          expect(pOld.dataset.elevenMarker).toBeUndefined();
          expect(pOld.dataset.elevenSeen).toBeUndefined();

          // Scrolling a newer post into view must NOT advance seenUntil while stood down.
          intersect(pNew, 1, 300);
          await vi.advanceTimersByTimeAsync(2500);
          expect(
            ((await chrome.storage.local.get('catchUp')).catchUp as { seenUntil: number })
              .seenUntil,
          ).toBe(BOUNDARY);

          // Even after picking Recent without a fresh first page yet (and a cursor batch arriving),
          // Catch-up stays stood down on the mixed timeline.
          send(events.followingOverride, false);
          onDataCb?.();
          intersect(pLater, 1, 300);
          await vi.advanceTimersByTimeAsync(2500);
          expect(pOld.dataset.elevenMarker).toBeUndefined();
          expect(
            ((await chrome.storage.local.get('catchUp')).catchUp as { seenUntil: number })
              .seenUntil,
          ).toBe(BOUNDARY);

          // Once a fresh first page in Recent order arrives, Catch-up resumes.
          send(events.followingFirstPage, 'recent');
          expect(catchUpMessages.at(-1)).toEqual({ reading: true });
          expect(pOld.dataset.elevenMarker).toContain('You’re caught up');
          intersect(pLater, 1, 300);
          await vi.advanceTimersByTimeAsync(2500);
          expect(
            ((await chrome.storage.local.get('catchUp')).catchUp as { seenUntil: number })
              .seenUntil,
          ).toBe(tLater);
        } finally {
          sub.abort();
        }
      });
    }
  },
);
