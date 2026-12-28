// What the page script reads on X's new client: posts are only filtered where the requests that
// load more of them can be held, so those from a timeline it can't hold are left unread. And what it
// adds from X's own store when a page's first posts came without a request.

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { defaultPageConfig, events, type PageConfig, receive, send } from '../src/core/bridge.ts';
import type { FollowingOrder, TimelineEntry, TweetMeta } from '../src/core/tweets.ts';
import { installHooks } from '../src/page/hooks.ts';
import { defaultPacerOptions } from '../src/page/pace.ts';
import {
  cursorEntry,
  entry,
  FakeStore,
  mountReact,
  tweet as storeTweet,
  unmountReact,
} from './helpers/x-store.ts';

const originalFetch = window.fetch;
const scope = new AbortController();
const tweets: string[] = [];
const entries: string[] = [];
const orders: FollowingOrder[] = [];
let body: unknown;
const network = vi.fn<typeof fetch>();

const tweet = (id: string) => ({
  __typename: 'Tweet',
  rest_id: id,
  core: {
    user_results: {
      result: { __typename: 'User', rest_id: `1000${id}`, core: { screen_name: `acct${id}` } },
    },
  },
  legacy: { full_text: 'hello', created_at: 'Tue Dec 22 10:00:00 +0000 2026' },
});
const cursor = { __typename: 'TimelineTimelineCursor', cursor_type: 'Bottom', value: 'next' };

beforeAll(() => {
  window.fetch = network;
  network.mockImplementation(async () => new Response(JSON.stringify(body), { status: 200 }));
  installHooks('new');
  receive<TweetMeta[]>(
    events.tweets,
    (list) => tweets.push(...list.map((t) => t.id)),
    scope.signal,
  );
  receive<TimelineEntry[]>(
    events.entries,
    (list) => entries.push(...list.flatMap((e) => e.ids)),
    scope.signal,
  );
  receive<FollowingOrder>(events.followingOrder, (order) => orders.push(order), scope.signal);
});

beforeEach(() => {
  tweets.length = 0;
  entries.length = 0;
  orders.length = 0;
  send(events.config, defaultPageConfig);
  network.mockClear();
});

afterAll(() => {
  scope.abort();
  window.fetch = originalFetch;
});

async function load(operation: string, response: unknown) {
  body = response;
  await window.fetch(`https://api.x.com/graphql/qid/${operation}`);
  await new Promise((resolve) => setTimeout(resolve));
}

it.each([
  'HomeTimeline',
  'HomeTimelineQuery',
  'ListTimeline',
  'UserRepliesTimeline',
  'UserRepostsTimeline',
  'TweetDetail',
  'TweetDetailQuery',
  'SearchByRawQuery',
])('reads the posts of %s, whose next page it can hold', async (operation) => {
  await load(operation, [tweet('1'), cursor]);
  expect(tweets).toEqual(['1']);
});

it.each(['HomeForYouTimeline', 'TweetDetailV2', 'UserTweets', 'UserLikesTimeline'])(
  'leaves the posts of %s unread: nothing holds its next page',
  async (operation) => {
    await load(operation, [tweet('2'), cursor]);
    expect([tweets, entries]).toEqual([[], []]);
  },
);

it('reads a post that comes on its own', async () => {
  await load('TweetResultByRestId', tweet('3'));
  expect(tweets).toEqual(['3']);
});

it('leaves new-client Following untouched when a Catch-up mark is sent', async () => {
  history.pushState(null, '', '/home');
  send(events.catchUp, { boundary: Number.MAX_SAFE_INTEGER });
  send(events.catchUp, { reading: true });
  try {
    await load('HomeLatestTimelineQuery', [tweet('4'), cursor]);
    network.mockClear();
    await window.fetch('https://api.x.com/graphql/qid/HomeLatestTimelineQuery', {
      method: 'POST',
      body: JSON.stringify({ variables: { cursor: 'next' }, queryId: 'qid' }),
    });
    expect(network).toHaveBeenCalledTimes(1);
  } finally {
    send(events.catchUp, { boundary: 0 });
    history.replaceState(null, '', '/');
  }
});

describe('Following order on the new client', () => {
  const api = 'https://api.x.com/graphql/qid/HomeLatestTimelineQuery';
  const sameOrigin = 'https://x.com/i/api/graphql/qid/HomeLatestTimelineQuery';
  const postBody = (variables: Record<string, unknown>) =>
    JSON.stringify({ variables, features: { sample: true }, queryId: 'qid' });

  it.each([
    ['api.x.com', api],
    ['same-origin /i/api/graphql', sameOrigin],
  ])(
    'rewrites only enableRanking on %s when followingRecent is on, and reports recent',
    async (_label, url) => {
      send(events.config, { ...defaultPageConfig, followingRecent: true });
      const controller = new AbortController();
      const raw = postBody({ count: 20, enableRanking: true, includePromotedContent: true });
      const init = {
        method: 'POST',
        headers: { authorization: 'Bearer tok', 'content-type': 'application/json' },
        body: raw,
        credentials: 'include' as const,
        signal: controller.signal,
        deferBounceCheck: true,
      } as RequestInit;

      await window.fetch(url, init);

      expect(network).toHaveBeenCalledTimes(1);
      const [sentUrl, sentInit] = network.mock.calls[0] ?? [];
      expect(sentUrl).toBe(url);
      expect(sentInit).not.toBe(init);
      expect(init.body).toBe(raw);
      expect(JSON.parse(String(sentInit?.body))).toEqual({
        variables: { count: 20, enableRanking: false, includePromotedContent: true },
        features: { sample: true },
        queryId: 'qid',
      });
      expect((sentInit as Record<string, unknown> | undefined)?.deferBounceCheck).toBe(true);
      expect(sentInit?.signal).toBe(controller.signal);
      expect(sentInit?.headers).toBe(init.headers);
      expect(sentInit?.credentials).toBe('include');
      expect(orders).toEqual(['recent']);
    },
  );

  it('leaves the request untouched and still reports the order when followingRecent is off or already false', async () => {
    const popularInit: RequestInit = {
      method: 'POST',
      body: postBody({ count: 20, enableRanking: true }),
    };
    const recentInit: RequestInit = {
      method: 'POST',
      body: postBody({ count: 20, enableRanking: false }),
    };

    await window.fetch(api, popularInit);
    await window.fetch(api, recentInit);
    send(events.config, { ...defaultPageConfig, followingRecent: true });
    await window.fetch(api, recentInit);

    expect(network.mock.calls.map((c) => c[1])).toEqual([popularInit, recentInit, recentInit]);
    expect(orders).toEqual(['popular', 'recent', 'recent']);
  });

  it('leaves requests without a boolean enableRanking or with invalid JSON untouched', async () => {
    send(events.config, { ...defaultPageConfig, followingRecent: true });
    const noFlag: RequestInit = { method: 'POST', body: postBody({ count: 20, cursor: 'c1' }) };
    const badJson: RequestInit = { method: 'POST', body: '{not json' };

    await window.fetch(api, noFlag);
    await window.fetch(api, badJson);

    expect(network.mock.calls.map((c) => c[1])).toEqual([noFlag, badJson]);
    expect(orders).toEqual([]);
  });

  it('does not rewrite or report an already-aborted fetch', async () => {
    send(events.config, { ...defaultPageConfig, followingRecent: true });
    const controller = new AbortController();
    controller.abort('cancelled');
    const init: RequestInit = {
      method: 'POST',
      body: postBody({ count: 20, enableRanking: true }),
      signal: controller.signal,
    };

    await window.fetch(api, init);
    expect(network.mock.calls[0]?.[1]).toBe(init);
    expect(orders).toEqual([]);
  });

  it('rewrites GET variables too if X sends HomeLatestTimelineQuery as GET', async () => {
    send(events.config, { ...defaultPageConfig, followingRecent: true });
    const url = `${api}?variables=${encodeURIComponent(JSON.stringify({ count: 20, enableRanking: true }))}&features=%7B%7D`;

    await window.fetch(url, { method: 'GET' });

    const sent = new URL(String(network.mock.calls[0]?.[0]));
    expect(JSON.parse(sent.searchParams.get('variables') ?? '{}')).toEqual({
      count: 20,
      enableRanking: false,
    });
    expect(sent.searchParams.get('features')).toBe('{}');
    expect(orders).toEqual(['recent']);
  });

  it('rewrites enableRanking and still holds a paced next-page request until release', async () => {
    send(events.config, { ...defaultPageConfig, followingRecent: true, pace: ['timeline'] });
    const settled = () => new Promise((resolve) => setTimeout(resolve));

    const sendPage = async (cursorValue?: string, nextBottom?: string) => {
      body = nextBottom
        ? [{ __typename: 'TimelineTimelineCursor', cursor_type: 'Bottom', value: nextBottom }]
        : [];
      const vars = cursorValue
        ? { count: 20, enableRanking: true, cursor: cursorValue }
        : { count: 20, enableRanking: true };
      const promise = window.fetch(api, { method: 'POST', body: postBody(vars) });
      await settled();
      return promise;
    };

    await sendPage(undefined, 'f-0');
    for (let i = 0; i < defaultPacerOptions.limit; i++) await sendPage(`f-${i}`, `f-${i + 1}`);
    const sentBeforeHold = network.mock.calls.length;

    const held = sendPage(`f-${defaultPacerOptions.limit}`);
    await settled();
    expect(network).toHaveBeenCalledTimes(sentBeforeHold);

    send(events.paceRelease);
    await held;
    expect(network).toHaveBeenCalledTimes(sentBeforeHold + 1);
    const heldSent = JSON.parse(String(network.mock.calls.at(-1)?.[1]?.body));
    expect(heldSent.variables).toEqual({
      count: 20,
      enableRanking: false,
      cursor: `f-${defaultPacerOptions.limit}`,
    });
  });
});

describe('a page whose first posts came without a request', () => {
  // One for the page, as X has it.
  const fake = new FakeStore();
  const setConfig = (config: Partial<PageConfig>) =>
    send(events.config, { ...defaultPageConfig, ...config });
  const settled = () => new Promise((resolve) => setTimeout(resolve));

  const url = (operation: string, cursor: string) =>
    `https://api.x.com/graphql/qid/${operation}?variables=${encodeURIComponent(JSON.stringify({ cursor }))}`;
  /** X loads the pages behind these cursors, one after another. The last one may be held. */
  const scroll = async (operation: string, cursors: string[]) => {
    let last: Promise<Response> | undefined;
    for (const cursor of cursors) {
      last = window.fetch(url(operation, cursor));
      await settled();
    }
    return { last };
  };
  const pages = (kind: string, type = 'Bottom') => {
    const cursors = Array.from({ length: defaultPacerOptions.limit + 1 }, (_, i) => `${kind}-${i}`);
    fake.add(
      kind,
      cursors.map((cursor) => cursorEntry(cursor, type)),
    );
    return cursors;
  };
  const sent = (operation: string, cursor: string) =>
    network.mock.calls.filter(([to]) => to === url(operation, cursor)).length;

  beforeEach(() => {
    history.pushState(null, '', '/op/status/700');
    fake.add('timeline', [entry(storeTweet('700', { author: 'op' }))]);
    mountReact(fake.router);
    setConfig({ pace: ['replies'] });
    body = {};
    network.mockClear();
  });
  afterEach(() => {
    setConfig({});
    unmountReact();
    history.pushState(null, '', '/');
  });

  it('gets them from the store when asked, in the way of a response', () => {
    send(events.postsWanted, ['700', '701']);
    expect(tweets).toEqual(['700']);
    expect(network).not.toHaveBeenCalled();
  });

  it('holds the next page by a cursor no response had, and sends it exactly once', async () => {
    send(events.postsWanted, ['700']);
    const cursors = pages('unseen');
    const last = cursors.at(-1) as string;
    const held = await scroll('TweetDetail', cursors);
    expect(sent('TweetDetail', last)).toBe(0);

    send(events.paceRelease);
    await held.last;
    send(events.paceRelease);
    await settled();
    expect(sent('TweetDetail', last)).toBe(1);
    expect(network).toHaveBeenCalledTimes(cursors.length);
  });

  it('lets cursors go that aren’t for the next page down, or that the store doesn’t have', async () => {
    send(events.postsWanted, ['700']);
    const other = ['a', 'b', 'c', 'd', 'e', 'f'].map((c) => `strange-${c}`);
    await scroll('TweetDetail', [...pages('newer', 'Top'), ...other]);
    expect(network).toHaveBeenCalledTimes(defaultPacerOptions.limit + 1 + other.length);
  });

  it('leaves the store alone where it supplied nothing', async () => {
    history.pushState(null, '', '/op/status/703');
    const { reads } = fake;
    await scroll('TweetDetail', pages('polled', 'Top'));
    expect(fake.reads).toBe(reads);
  });

  it('holds a request by any name once it has supplied posts, and only on that page', async () => {
    history.pushState(null, '', '/op/status/702');
    const before = pages('before');
    await scroll('RenamedDetail', before); // Nothing supplied yet: nothing is filtered.
    expect(network).toHaveBeenCalledTimes(before.length);

    send(events.postsWanted, ['700']);
    const after = pages('after');
    await scroll('RenamedDetail', after);
    expect(sent('RenamedDetail', after.at(-1) as string)).toBe(0);
    send(events.paceRelease);
    await settled();

    history.pushState(null, '', '/op/status/702/photo/1');
    const photo = pages('photo');
    await scroll('RenamedDetail', photo);
    expect(sent('RenamedDetail', photo.at(-1) as string)).toBe(0);
    send(events.paceRelease);
    await settled();

    history.pushState(null, '', '/op/status/701');
    const elsewhere = pages('elsewhere');
    await scroll('RenamedDetail', elsewhere);
    expect(sent('RenamedDetail', elsewhere.at(-1) as string)).toBe(1);
  });
});
