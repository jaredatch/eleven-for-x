// What the page script reads on X's new client: posts are only filtered where the requests that
// load more of them can be held, so those from a timeline it can't hold are left unread.

import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { events, receive } from '../src/core/bridge.ts';
import type { TimelineEntry, TweetMeta } from '../src/core/tweets.ts';
import { installHooks } from '../src/page/hooks.ts';

const originalFetch = window.fetch;
const scope = new AbortController();
const tweets: string[] = [];
const entries: string[] = [];
let body: unknown;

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
  window.fetch = vi.fn(async () => new Response(JSON.stringify(body), { status: 200 }));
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
  'UserOriginalsTimeline',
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
