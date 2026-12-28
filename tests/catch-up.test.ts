import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type CatchUpMessage, events, receive } from '../src/core/bridge.ts';
import type { FeatureContext } from '../src/core/feature.ts';
import type { Route } from '../src/core/route.ts';
import { addEntries, setFollowingOrder } from '../src/core/tweets.ts';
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

    // Mark sent once on Home arrival, and DOM reach reported at most once (even with two seen posts).
    expect(messages).toEqual([{ boundary: 1_700_000_000_000 }, { reached: true }]);

    // Additional data checks during the same visit do not re-send reached.
    dataCb?.();
    expect(messages).toEqual([{ boundary: 1_700_000_000_000 }, { reached: true }]);

    // Leaving Home clears the mark.
    routeCb?.({ name: 'explore', path: '/explore' });
    expect(messages.at(-1)).toEqual({ boundary: 0 });

    // Stopping also clears.
    routeCb?.({ name: 'home', path: '/home' });
    await settled();
    expect(messages.at(-2)).toEqual({ boundary: 1_700_000_000_000 });
    expect(messages.at(-1)).toEqual({ reached: true });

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
});
