import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type CatchUpMessage, events, receive } from '../src/core/bridge.ts';
import type { FeatureContext } from '../src/core/feature.ts';
import type { Route } from '../src/core/route.ts';
import { addEntries, addTweets, setFollowingOrder } from '../src/core/tweets.ts';
import catchUp from '../src/features/catch-up/index.ts';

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
