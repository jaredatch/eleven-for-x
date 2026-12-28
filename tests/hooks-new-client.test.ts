// What the page script reads on X's new client: posts are only filtered where the requests that
// load more of them can be held, so those from a timeline it can't hold are left unread. And what it
// adds from X's own store when a page's first posts came without a request.

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { defaultPageConfig, events, type PageConfig, receive, send } from '../src/core/bridge.ts';
import type { TimelineEntry, TweetMeta } from '../src/core/tweets.ts';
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
});

beforeEach(() => {
  tweets.length = 0;
  entries.length = 0;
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
