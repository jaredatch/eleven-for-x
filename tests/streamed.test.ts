// Posts that X's new client had in its HTML, from the page through both scripts and back: asked
// for once, a bounded number of times, and folded before the page is painted.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { events } from '../src/core/bridge.ts';
import { h } from '../src/core/dom.ts';
import { LISTS_KEY } from '../src/core/lists.ts';
import type { StoredSettings } from '../src/core/settings.ts';
import { focusedPost, leftMenu, post, row, timeline } from './helpers/x-new.ts';
import {
  entry,
  FakeStore,
  mountReact,
  tweet as storeTweet,
  unmountReact,
} from './helpers/x-store.ts';

const root = document.documentElement;
const originals = {
  fetch: window.fetch,
  open: XMLHttpRequest.prototype.open,
  send: XMLHttpRequest.prototype.send,
  pushState: history.pushState,
  replaceState: history.replaceState,
};

let fake: FakeStore;
let questions: string[][] = [];
let list: HTMLElement;
let network: ReturnType<typeof vi.fn>;
const cleanups: (() => void)[] = [];

/** Posts days apart, so that no reply is inhumanly fast. */
const at = (n: number) => String(BigInt(n) << 50n);
const [OP, PLAIN, VERIFIED, AD, ANSWERED, ANSWER, MISSING] = [1, 2, 3, 4, 5, 6, 7].map(at) as [
  string,
  string,
  string,
  string,
  string,
  string,
  string,
];

/** Lets observers and microtasks run, and nothing that waits for a timer. */
const beforePaint = async () => {
  for (let i = 0; i < 10; i++) await Promise.resolve();
};
const answer = (id: string, more: object = {}) =>
  storeTweet(id, { replyTo: OP, conversation: OP, ...more });
const show = (...ids: string[]) => list.append(...ids.map((id) => row(post(id))));
const line = (id: string) =>
  document.querySelector<HTMLElement>(`[data-href$="/status/${id}"]`)?.dataset.elevenCollapsed;

/** Opens a page of a client directly, with both of Eleven's scripts on it. */
async function open(client: 'new' | 'old', path: string, settings: StoredSettings = {}) {
  for (const target of [document, window]) {
    const add = target.addEventListener;
    const spy = vi.spyOn(target, 'addEventListener').mockImplementation(((
      ...args: Parameters<typeof add>
    ) => {
      add.apply(target, args);
      cleanups.push(() => target.removeEventListener(args[0], args[1], args[2]));
    }) as typeof add);
    cleanups.push(() => spy.mockRestore());
  }
  const Real = globalThis.MutationObserver;
  vi.stubGlobal(
    'MutationObserver',
    class extends Real {
      constructor(callback: MutationCallback) {
        super(callback);
        cleanups.push(() => this.disconnect());
      }
    },
  );
  document.addEventListener(events.postsWanted, (event) =>
    questions.push(JSON.parse((event as CustomEvent<string>).detail)),
  );
  history.replaceState(null, '', path);
  if (client === 'new') {
    root.setAttribute('data-app-env', 'prod');
    root.setAttribute('data-app-version', 'a1b2c3');
  }
  await chrome.storage.sync.set({ settings });
  vi.resetModules();
  const { installHooks } = await import('../src/page/hooks.ts');
  installHooks(client);
  const { boot } = await import('../src/content/engine.ts');
  await boot();
  await beforePaint();
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  Object.assign(chrome.runtime, { sendMessage: vi.fn(async () => undefined) });
  network = vi.fn(async () => new Response('{}'));
  window.fetch = network as unknown as typeof fetch;
  fake = new FakeStore();
  questions = [];
  list = timeline(row(focusedPost()));
  document.body.append(list);
});

afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  Object.assign(window, { fetch: originals.fetch });
  Object.assign(XMLHttpRequest.prototype, { open: originals.open, send: originals.send });
  Object.assign(history, {
    pushState: originals.pushState,
    replaceState: originals.replaceState,
  });
  unmountReact();
  document.body.replaceChildren();
  for (const { name } of [...root.attributes]) root.removeAttribute(name);
  (chrome.storage.sync as unknown as { clear(): void }).clear();
  (chrome.storage.local as unknown as { clear(): void }).clear();
  localStorage.clear();
});

describe('on a post’s page of the new client', () => {
  const page = [
    entry(storeTweet(OP, { author: 'op' })),
    entry(answer(PLAIN)),
    entry(answer(VERIFIED, { verified: true })),
    entry(answer(AD), { ad: true }),
    entry(answer(ANSWERED)),
    entry(answer(ANSWER, { author: 'op', replyTo: ANSWERED })),
  ];

  it('folds a streamed reply before it is painted, and asks once for all added together', async () => {
    mountReact(fake.router);
    await open('new', `/op/status/${OP}`);
    fake.add('detail', page);
    questions = [];
    show(PLAIN, VERIFIED, AD, ANSWERED, ANSWER);
    await beforePaint();

    expect(line(PLAIN)).toBeDefined();
    // Verified, an ad, and one the author answered.
    for (const id of [VERIFIED, AD, ANSWERED, ANSWER]) expect(line(id)).toBeUndefined();
    expect(questions).toEqual([[PLAIN, VERIFIED, AD, ANSWERED, ANSWER]]);
    expect(network).not.toHaveBeenCalled();
  });

  it('knows of the author’s answer before that one is on the page', async () => {
    fake.add('detail', page);
    mountReact(fake.router);
    await open('new', `/op/status/${OP}`);
    show(ANSWERED);
    await beforePaint();
    expect(line(ANSWERED)).toBeUndefined();
  });

  it('asks again until X’s code has started, and then no more', async () => {
    show(PLAIN, VERIFIED);
    await open('new', `/op/status/${OP}`);
    expect(questions).toEqual([[PLAIN, VERIFIED, OP]]);
    await vi.advanceTimersByTimeAsync(1000);
    expect(line(PLAIN)).toBeUndefined();

    fake.add('detail', page);
    mountReact(fake.router);
    await vi.advanceTimersByTimeAsync(1000);
    expect(line(PLAIN)).toBeDefined();
    const asked = questions.length;
    await vi.advanceTimersByTimeAsync(60_000);
    expect(questions).toHaveLength(asked);
  });

  it('stops asking for a post the store doesn’t have, also when it comes back', async () => {
    mountReact(fake.router);
    await open('new', `/op/status/${OP}`);
    show(MISSING);
    await vi.advanceTimersByTimeAsync(60_000);
    const asked = questions.filter((ids) => ids.includes(MISSING)).length;
    expect(asked).toBeGreaterThan(5);
    expect(asked).toBeLessThan(20);

    list.lastElementChild?.remove();
    show(MISSING);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(questions.filter((ids) => ids.includes(MISSING))).toHaveLength(asked);
  });

  it('asks nothing while no feature filters posts', async () => {
    mountReact(fake.router);
    await open('new', `/op/status/${OP}`, {
      features: { bots: { on: false }, 'reply-triage': { on: false } },
    });
    show(PLAIN);
    await vi.advanceTimersByTimeAsync(5000);
    expect(questions).toEqual([]);
  });

  it('labels a streamed reply before paint when filters are set to Label (no pacing)', async () => {
    mountReact(fake.router);
    await open('new', `/op/status/${OP}`, {
      features: {
        bots: { on: false },
        'reply-triage': { on: true, opts: { filtered: 'label' } },
      },
    });
    fake.add('detail', page);
    questions = [];
    show(PLAIN, VERIFIED, AD);
    await beforePaint();

    const plainEl = document.querySelector<HTMLElement>(`[data-href$="/status/${PLAIN}"]`);
    expect(plainEl?.dataset.elevenLabelled).toBe('reply-triage');
    expect(plainEl?.dataset.elevenLabel).toBe('unverified account');
    expect(plainEl?.dataset.elevenCollapsed).toBeUndefined();
    expect(
      document.querySelector<HTMLElement>(`[data-href$="/status/${VERIFIED}"]`)?.dataset
        .elevenLabelled,
    ).toBeUndefined();
    expect(
      document.querySelector<HTMLElement>(`[data-href$="/status/${AD}"]`)?.dataset.elevenLabelled,
    ).toBeUndefined();
  });

  it('asks nothing when Reply triage has every rule and Highlight switched off', async () => {
    mountReact(fake.router);
    await open('new', `/op/status/${OP}`, {
      features: {
        bots: { on: false },
        'reply-triage': {
          on: true,
          opts: {
            highlight: false,
            unverified: false,
            newAccounts: 'off',
            fast: false,
            ratio: false,
            bot: false,
          },
        },
      },
    });
    show(PLAIN);
    await vi.advanceTimersByTimeAsync(5000);
    expect(questions).toEqual([]);
  });

  it('highlights a followed streamed reply on a post page when only Highlight is on', async () => {
    const friend = at(8);
    fake.add('detail', [
      entry(storeTweet(OP, { author: 'op' })),
      entry(
        answer(friend, {
          person: {
            is_following: true,
            relationship_perspectives: { following: true, followed_by: false },
          },
        }),
      ),
    ]);
    mountReact(fake.router);
    await open('new', `/op/status/${OP}`, {
      features: {
        bots: { on: false },
        'reply-triage': {
          on: true,
          opts: {
            highlight: true,
            unverified: false,
            newAccounts: 'off',
            fast: false,
            ratio: false,
            bot: false,
          },
        },
      },
    });
    questions = [];
    show(friend);
    await beforePaint();
    expect(
      document.querySelector<HTMLElement>(`[data-href$="/status/${friend}"]`)?.dataset
        .elevenHighlight,
    ).toBe('');
  });

  it.each([
    ['/search', 'label'],
    ['/home', 'label'],
    ['/op/with_replies', 'label'],
    ['/search', 'highlight-only'],
    ['/home', 'highlight-only'],
  ] as const)('asks nothing on %s when only Reply triage (%s) is on', async (path, mode) => {
    mountReact(fake.router);
    list.replaceChildren();
    if (path === '/home') {
      document.body.prepend(
        h('button', {
          role: 'tab',
          'data-pinned-timeline': 'following',
          'aria-selected': 'true',
        }),
      );
    }
    const opts: Record<string, boolean | string> =
      mode === 'label'
        ? { filtered: 'label' }
        : {
            highlight: true,
            unverified: false,
            newAccounts: 'off',
            fast: false,
            ratio: false,
            bot: false,
          };
    await open('new', path, {
      features: { bots: { on: false }, 'reply-triage': { on: true, opts } },
    });
    show(PLAIN);
    await vi.advanceTimersByTimeAsync(5000);
    expect(questions).toEqual([]);
  });

  it('reads streamed posts on search when Bots is set to Label', async () => {
    const flagged = storeTweet(PLAIN, { author: 'bot1', person: { rest_id: '777' } });
    fake.add('search', [entry(flagged)]);
    await chrome.storage.local.set({
      [LISTS_KEY]: {
        version: 1,
        updated: 'now',
        lists: [{ source: 'https://example.com', reason: 'spam', strict: '777', rest: '' }],
      },
    });
    mountReact(fake.router);
    list.replaceChildren();
    await open('new', '/search', {
      features: {
        bots: { on: true, opts: { filtered: 'label' } },
        'reply-triage': { on: false },
      },
    });
    questions = [];
    show(PLAIN);
    await beforePaint();
    await vi.advanceTimersByTimeAsync(50);
    const el = document.querySelector<HTMLElement>(`[data-href$="/status/${PLAIN}"]`);
    expect(el?.dataset.elevenLabelled).toBe('bots');
    expect(el?.dataset.elevenLabel).toBe('account flagged as spam');
  });

  it.each(['/op/with_replies', '/op/reposts'])(
    'asks nothing on %s when only Reposts is on',
    async (path) => {
      mountReact(fake.router);
      list.replaceChildren();
      await open('new', path, {
        features: {
          bots: { on: false },
          'reply-triage': { on: false },
          reposts: { on: true, opts: { reposts: 'collapse' } },
        },
      });
      show(PLAIN);
      await vi.advanceTimersByTimeAsync(5000);
      expect(questions).toEqual([]);
    },
  );

  it('still asks on lists when only Reposts is on', async () => {
    mountReact(fake.router);
    list.replaceChildren();
    await open('new', '/i/lists/5', {
      features: {
        bots: { on: false },
        'reply-triage': { on: false },
        reposts: { on: true, opts: { reposts: 'collapse' } },
      },
    });
    questions = [];
    show(PLAIN);
    await beforePaint();
    expect(questions).toEqual([[PLAIN]]);
  });

  it('labels a streamed reply when only Word filters is active and set to Label', async () => {
    await chrome.storage.local.set({ words: ['hello'] });
    document.body.prepend(leftMenu('viewer'));
    mountReact(fake.router);
    await open('new', `/op/status/${OP}`, {
      features: {
        bots: { on: false },
        'reply-triage': { on: false },
        words: { on: true, opts: { filtered: 'label' } },
      },
    });
    fake.add('detail', [
      entry(storeTweet(OP, { author: 'op' })),
      entry(answer(PLAIN, { more: { details: { full_text: 'hello world' } } })),
      entry(answer(VERIFIED, { verified: true, more: { details: { full_text: 'quiet post' } } })),
    ]);
    questions = [];
    show(PLAIN, VERIFIED);
    await beforePaint();

    const plainEl = document.querySelector<HTMLElement>(`[data-href$="/status/${PLAIN}"]`);
    expect(plainEl?.dataset.elevenLabelled).toBe('words');
    expect(plainEl?.dataset.elevenLabel).toBe('matches “\u2068hello\u2069”');
    expect(
      document.querySelector<HTMLElement>(`[data-href$="/status/${VERIFIED}"]`)?.dataset
        .elevenLabelled,
    ).toBeUndefined();
    (chrome.storage.local as unknown as { clear(): void }).clear();
  });


  it('asks nothing about a post a response had', async () => {
    mountReact(fake.router);
    await open('new', `/op/status/${OP}`);
    network.mockImplementation(async () => new Response(JSON.stringify(page)));
    await window.fetch('https://api.x.com/graphql/qid/TweetDetail');
    await vi.advanceTimersByTimeAsync(100);
    questions = [];
    const { reads } = fake;
    show(PLAIN, VERIFIED, ANSWERED);
    await vi.advanceTimersByTimeAsync(5000);
    expect(line(PLAIN)).toBeDefined();
    expect(questions).toEqual([]);
    expect(fake.reads).toBe(reads);
  });
});

it.each([
  ['the old client', 'old', `/op/status/${OP}`, true],
  ['a page where nothing is filtered', 'new', '/i/bookmarks', true],
  ['Eleven switched off', 'new', `/op/status/${OP}`, false],
] as const)('does nothing, given %s', async (_what, client, path, enabled) => {
  fake.add('detail', [entry(answer(PLAIN))]);
  mountReact(fake.router);
  await open(client, path, enabled ? {} : { disabled: true });
  show(PLAIN);
  if (client === 'old') {
    const link = h('a', { href: `/someone/status/${PLAIN}` }, h('time'));
    const article = h('article', { 'data-testid': 'tweet' }, link);
    document.body.append(h('div', { 'data-testid': 'cellInnerDiv' }, article));
    const variables = encodeURIComponent(JSON.stringify({ cursor: 'unseen' }));
    await window.fetch(`https://x.com/i/api/graphql/qid/TweetDetail?variables=${variables}`);
  }
  await vi.advanceTimersByTimeAsync(5000);
  expect(questions).toEqual([]);
  expect(fake.reads + fake.scans).toBe(0);
});
