// Black-box tests for the MAIN-world request hooks: Eleven only observes X's traffic, adjusts
// specific variables on requests X is already making, paces next-page loads without dropping or
// duplicating them, and never originates a request of its own.

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  defaultPageConfig,
  events,
  FOLLOWING_POPULAR_KEY,
  PAGE_CONFIG_KEY,
  type PacedSurface,
  type PageConfig,
  receive,
  send,
} from '../src/core/bridge.ts';
import type { TimelineEntry, TweetMeta } from '../src/core/tweets.ts';
import { installHooks } from '../src/page/hooks.ts';
import { defaultPacerOptions } from '../src/page/pace.ts';

const responses = new WeakMap<XMLHttpRequest, string>();
const xhrOpen = vi.fn<(method: string, url: string | URL, ...rest: unknown[]) => void>();
const xhrSend = vi.fn<(body?: Document | XMLHttpRequestBodyInit | null) => void>();
const xhrAbort = vi.fn<() => void>();
const fetchSpy = vi.fn<(input: RequestInfo | URL, init?: RequestInit) => Promise<Response>>();

const xhrProps = ['responseText', 'response', 'status', 'readyState'] as const;
const originals = {
  open: XMLHttpRequest.prototype.open,
  send: XMLHttpRequest.prototype.send,
  abort: XMLHttpRequest.prototype.abort,
  descriptors: xhrProps.map(
    (k) => [k, Object.getOwnPropertyDescriptor(XMLHttpRequest.prototype, k)] as const,
  ),
  fetch: window.fetch,
  pushState: history.pushState,
  replaceState: history.replaceState,
};

let callsAtInstall = { open: 0, send: 0, fetch: 0 };
let scope = new AbortController();
/** Bottom cursors are remembered across tests, so each test gets its own prefix. */
let cursorRun = 0;

const counts = () => ({
  open: xhrOpen.mock.calls.length,
  send: xhrSend.mock.calls.length,
  fetch: fetchSpy.mock.calls.length,
});
const setConfig = (partial: Partial<PageConfig>) =>
  send(events.config, { ...defaultPageConfig, ...partial });

function graphqlUrl(
  operation: string,
  variables?: Record<string, unknown>,
  extra: Record<string, string> = {},
) {
  const url = new URL(`https://x.com/i/api/graphql/qid/${operation}`);
  if (variables) url.searchParams.set('variables', JSON.stringify(variables));
  for (const [k, v] of Object.entries(extra)) url.searchParams.set(k, v);
  return url.toString();
}

function xhrRequest(method: string, url: string, body: XMLHttpRequestBodyInit | null = null) {
  const xhr = new XMLHttpRequest();
  xhr.open(method, url);
  xhr.send(body);
  return xhr;
}

function deliver(xhr: XMLHttpRequest, payload: unknown) {
  responses.set(xhr, JSON.stringify(payload));
  xhr.dispatchEvent(new Event('load'));
}

const bottomCursor = (value: string) => ({
  __typename: 'TimelineTimelineCursor',
  cursorType: 'Bottom',
  value,
});
const pageBody = (cursor?: string) =>
  JSON.stringify({ variables: cursor ? { count: 20, cursor } : { count: 20 }, queryId: 'qid' });

/** Uses up the automatic-load allowance and returns the next known bottom cursor and send count. */
function exhaustPacer() {
  const prefix = `run-${++cursorRun}`;
  const url = graphqlUrl('HomeTimeline');
  deliver(xhrRequest('POST', url, pageBody()), bottomCursor(`${prefix}-0`));
  for (let i = 0; i < defaultPacerOptions.limit; i++) {
    deliver(
      xhrRequest('POST', url, pageBody(`${prefix}-${i}`)),
      bottomCursor(`${prefix}-${i + 1}`),
    );
  }
  return {
    nextCursor: `${prefix}-${defaultPacerOptions.limit}`,
    sent: 1 + defaultPacerOptions.limit,
  };
}

function trackPace() {
  const held: PacedSurface[] = [];
  let cleared = 0;
  receive<PacedSurface>(events.paceHeld, (surface) => held.push(surface), scope.signal);
  receive(events.paceCleared, () => cleared++, scope.signal);
  return { held, cleared: () => cleared };
}

beforeAll(() => {
  const getters: Record<(typeof xhrProps)[number], (xhr: XMLHttpRequest) => unknown> = {
    responseText: (xhr) => responses.get(xhr) ?? '',
    response: (xhr) => {
      const raw = responses.get(xhr) ?? '';
      return xhr.responseType === 'json' && raw ? JSON.parse(raw) : raw;
    },
    status: (xhr) => (responses.has(xhr) ? 200 : 0),
    readyState: (xhr) => (responses.has(xhr) ? 4 : 0),
  };
  for (const key of xhrProps) {
    Object.defineProperty(XMLHttpRequest.prototype, key, {
      configurable: true,
      get(this: XMLHttpRequest) {
        return getters[key](this);
      },
    });
  }
  XMLHttpRequest.prototype.open = xhrOpen as unknown as typeof XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.send = xhrSend as unknown as typeof XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.abort = xhrAbort as unknown as typeof XMLHttpRequest.prototype.abort;
  window.fetch = fetchSpy as unknown as typeof window.fetch;

  localStorage.setItem(PAGE_CONFIG_KEY, JSON.stringify(defaultPageConfig));
  installHooks('old');
  callsAtInstall = counts();
});

beforeEach(() => {
  scope = new AbortController();
  sessionStorage.clear();
  setConfig({});
  send(events.replyView, false);
  xhrOpen.mockClear();
  xhrSend.mockClear();
  xhrAbort.mockClear();
  fetchSpy.mockReset();
  fetchSpy.mockImplementation(async () => new Response('{}', { status: 200 }));
});

afterEach(() => scope.abort());

afterAll(() => {
  setConfig({});
  sessionStorage.clear();
  send(events.replyView, false);
  XMLHttpRequest.prototype.open = originals.open;
  XMLHttpRequest.prototype.send = originals.send;
  XMLHttpRequest.prototype.abort = originals.abort;
  for (const [key, desc] of originals.descriptors) {
    if (desc) Object.defineProperty(XMLHttpRequest.prototype, key, desc);
  }
  window.fetch = originals.fetch;
  history.pushState = originals.pushState;
  history.replaceState = originals.replaceState;
  localStorage.removeItem(PAGE_CONFIG_KEY);
});

function apiUrl(operation: string, variables?: Record<string, unknown>) {
  const url = new URL(`https://api.x.com/graphql/qid/${operation}`);
  if (variables) url.searchParams.set('variables', JSON.stringify(variables));
  return url.toString();
}

const newClientCursor = (cursor_type: string, value: string) => ({
  __typename: 'TimelineTimelineCursor',
  cursor_type,
  value,
});

const sampleTweet = (id: string) => ({
  __typename: 'Tweet',
  rest_id: id,
  core: {
    user_results: {
      result: {
        __typename: 'User',
        rest_id: `1000${id}`,
        is_blue_verified: false,
        core: { screen_name: `acct${id}` },
      },
    },
  },
  legacy: { full_text: `post ${id}`, conversation_id_str: id },
});

/** The real one, also while a test has its timers faked. */
const later = setTimeout;
/** Until a response has been read: how many turns that takes depends on the Node version. */
const responseRead = () => new Promise((resolve) => later(resolve, 0));

/** Exhausts the pacer through new-client fetch requests on one operation and returns the next cursor. */
async function exhaustFetchPacer(
  operation: string,
  method: 'GET' | 'POST',
  extraVars: Record<string, unknown> = {},
) {
  const prefix = `fetch-${++cursorRun}`;
  const sendPage = async (cursor?: string, nextBottom?: string, top?: string) => {
    const vars = cursor ? { ...extraVars, cursor } : { ...extraVars };
    const cursors = [
      ...(top ? [newClientCursor('Top', top)] : []),
      ...(nextBottom ? [newClientCursor('Bottom', nextBottom)] : []),
    ];
    fetchSpy.mockResolvedValueOnce(
      new Response(JSON.stringify({ data: cursors }), { status: 200 }),
    );
    if (method === 'POST') {
      await window.fetch(apiUrl(operation), {
        method: 'POST',
        body: JSON.stringify({ variables: vars, queryId: 'qid' }),
      });
    } else {
      await window.fetch(apiUrl(operation, vars), { method: 'GET' });
    }
    await responseRead();
  };

  const topCursor = `${prefix}-top`;
  await sendPage(undefined, `${prefix}-0`, topCursor);
  for (let i = 0; i < defaultPacerOptions.limit; i++) {
    await sendPage(`${prefix}-${i}`, `${prefix}-${i + 1}`, topCursor);
  }
  return {
    nextCursor: `${prefix}-${defaultPacerOptions.limit}`,
    topCursor,
    sent: 1 + defaultPacerOptions.limit,
  };
}

describe('new-client fetch hooks', () => {
  it('reads SearchByRawQuery tweets and extracts HomeLatestTimelineQuery entries', async () => {
    const tweets: TweetMeta[] = [];
    const entries: TimelineEntry[] = [];
    receive<TweetMeta[]>(events.tweets, (batch) => tweets.push(...batch), scope.signal);
    receive<TimelineEntry[]>(events.entries, (batch) => entries.push(...batch), scope.signal);

    const searchPayload = { data: { item: sampleTweet('101') } };
    fetchSpy.mockResolvedValueOnce(new Response(JSON.stringify(searchPayload), { status: 200 }));
    const searchResponse = await window.fetch(
      apiUrl('SearchByRawQuery', { rawQuery: 'hello', count: 20 }),
      { method: 'GET' },
    );
    expect(searchResponse.bodyUsed).toBe(false);
    expect(await searchResponse.json()).toEqual(searchPayload);
    await responseRead();

    expect(tweets.map((t) => t.id)).toEqual(['101']);

    const followingPayload = {
      data: {
        entryId: 'tweet-202',
        content: { itemContent: { tweet_results: { result: sampleTweet('202') } } },
      },
    };
    fetchSpy.mockResolvedValueOnce(new Response(JSON.stringify(followingPayload), { status: 200 }));
    const followingResponse = await window.fetch(apiUrl('HomeLatestTimelineQuery'), {
      method: 'POST',
      body: JSON.stringify({ variables: { count: 20 }, queryId: 'qid' }),
    });
    expect(followingResponse.bodyUsed).toBe(false);
    expect(await followingResponse.json()).toEqual(followingPayload);
    await responseRead();

    expect(tweets.map((t) => t.id)).toEqual(['101', '202']);
    expect(entries.flatMap((e) => e.ids)).toEqual(['202']);
  });

  it('passes init through untouched with nothing dropped', async () => {
    setConfig({ followingRecent: true, repliesRanking: 'Recency' });
    const controller = new AbortController();
    const init = {
      method: 'POST',
      headers: { authorization: 'Bearer tok', 'content-type': 'application/json' },
      body: JSON.stringify({ variables: { count: 20, enableRanking: true }, queryId: 'qid' }),
      credentials: 'include' as const,
      signal: controller.signal,
      deferBounceCheck: true,
    } as RequestInit;
    const url = apiUrl('HomeLatestTimelineQuery');
    const fakeResponse = new Response('{}', { status: 200 });
    fetchSpy.mockResolvedValueOnce(fakeResponse);

    const result = await window.fetch(url, init);
    expect(result).toBe(fakeResponse);
    const sentInit = fetchSpy.mock.calls[0]?.[1] as Record<string, unknown> | undefined;
    expect(fetchSpy.mock.calls[0]?.[0]).toBe(url);
    expect(sentInit).toBe(init);
    expect(sentInit?.deferBounceCheck).toBe(true);
    expect(sentInit?.signal).toBe(controller.signal);
    expect(sentInit?.headers).toBe(init.headers);
  });

  it('does not half-apply old-client rewrites to new-client fetch requests, and never rewrites fetch or HomeLatestTimelineQuery XHR on the old client', async () => {
    setConfig({ followingRecent: true, repliesRanking: 'Recency' });
    const orders: string[] = [];
    receive<string>(events.followingOrder, (order) => orders.push(order), scope.signal);

    const detailWithString = apiUrl('TweetDetail', {
      focalTweetId: '555',
      rankingMode: 'Relevance',
    });
    const detailWithNull = apiUrl('TweetDetail', {
      focalTweetId: '555',
      rankingMode: null,
    });
    const sameOriginDetail = graphqlUrl('TweetDetail', {
      focalTweetId: '555',
      rankingMode: 'Relevance',
    });
    const followingUrl = apiUrl('HomeLatestTimelineQuery');
    const followingBody = JSON.stringify({
      variables: { count: 20, enableRanking: true },
      queryId: 'qid',
    });

    await window.fetch(detailWithString, { method: 'GET' });
    await window.fetch(detailWithNull, { method: 'GET' });
    await window.fetch(sameOriginDetail, { method: 'GET' });
    await window.fetch(followingUrl, { method: 'POST', body: followingBody });

    expect(fetchSpy.mock.calls.map((c) => c[0])).toEqual([
      detailWithString,
      detailWithNull,
      sameOriginDetail,
      followingUrl,
    ]);
    expect(fetchSpy.mock.calls[3]?.[1]?.body).toBe(followingBody);

    // Old-client XHR stays strictly HomeLatestTimeline, not HomeLatestTimelineQuery.
    const queryXhrUrl = graphqlUrl('HomeLatestTimelineQuery');
    xhrRequest('POST', queryXhrUrl, followingBody);
    expect(xhrSend.mock.calls[0]?.[0]).toBe(followingBody);
    expect(orders).toEqual([]);
  });

  it.each([
    ['HomeTimeline', 'POST', 'timeline', { count: 20 }],
    ['HomeLatestTimelineQuery', 'POST', 'timeline', { count: 20 }],
    ['ListTimeline', 'GET', 'timeline', { listId: '5', count: 20 }],
    ['UserRepliesTimeline', 'GET', 'timeline', { screenName: 'alice' }],
    ['UserRepostsTimeline', 'GET', 'timeline', { screenName: 'alice' }],
    ['TweetDetail', 'GET', 'replies', { focalTweetId: '99' }],
    ['SearchByRawQuery', 'GET', 'search', { rawQuery: 'cats' }],
  ] as const)(
    'paces %s (%s) on known bottom cursors, lets first pages and top cursors through, and sends held once',
    async (operation, method, surface, extraVars) => {
      setConfig({ pace: [surface] });
      const pace = trackPace();
      const { nextCursor, topCursor, sent } = await exhaustFetchPacer(operation, method, extraVars);
      expect(counts().fetch).toBe(sent);
      expect(pace.held).toEqual([]);

      // First page (no cursor) and polling (Top cursor) go straight through.
      const callPage = (cursor?: string) => {
        const vars = cursor ? { ...extraVars, cursor } : { ...extraVars };
        return method === 'POST'
          ? window.fetch(apiUrl(operation), {
              method: 'POST',
              body: JSON.stringify({ variables: vars, queryId: 'qid' }),
            })
          : window.fetch(apiUrl(operation, vars), { method: 'GET' });
      };

      await callPage();
      await callPage(topCursor);
      expect(counts().fetch).toBe(sent + 2);
      expect(pace.held).toEqual([]);

      // Known Bottom cursor is held until paceRelease, then sent exactly once.
      const heldPromise = callPage(nextCursor);
      expect(counts().fetch).toBe(sent + 2);
      expect(pace.held).toEqual([surface]);

      send(events.paceRelease);
      await heldPromise;
      expect(counts().fetch).toBe(sent + 3);
      expect(pace.cleared()).toBe(1);

      send(events.paceRelease);
      expect(counts().fetch).toBe(sent + 3);
    },
  );

  it.each(['UserTweets', 'UserLikesTimeline'])(
    'does not pace %s on the new client',
    async (operation) => {
      setConfig({ pace: ['timeline', 'replies', 'search'] });
      const pace = trackPace();
      const { nextCursor, sent } = await exhaustFetchPacer(operation, 'GET', {
        screenName: 'alice',
      });

      await window.fetch(apiUrl(operation, { screenName: 'alice', cursor: nextCursor }), {
        method: 'GET',
      });
      expect(counts().fetch).toBe(sent + 1);
      expect(pace.held).toEqual([]);
    },
  );

  it('never breaks X fetch when Eleven throws while inspecting or cloning', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const response = new Response('{"ok":true}', { status: 200 });
      vi.spyOn(response, 'clone').mockImplementation(() => {
        throw new Error('clone failed');
      });
      fetchSpy.mockResolvedValueOnce(response);

      const result = await window.fetch(apiUrl('HomeTimeline'), { method: 'POST', body: '{}' });
      expect(result).toBe(response);
      expect(await result.json()).toEqual({ ok: true });

      setConfig({ pace: ['timeline'] });
      const { nextCursor, sent } = await exhaustFetchPacer('HomeTimeline', 'POST', { count: 20 });
      const brokenSignal = {
        aborted: false,
        addEventListener() {
          throw new Error('broken signal');
        },
        removeEventListener() {},
      } as unknown as AbortSignal;

      const okResponse = new Response('{"still":"ok"}', { status: 200 });
      fetchSpy.mockResolvedValueOnce(okResponse);
      const afterBroken = await window.fetch(apiUrl('HomeTimeline'), {
        method: 'POST',
        body: pageBody(nextCursor),
        signal: brokenSignal,
      });
      expect(afterBroken).toBe(okResponse);
      expect(counts().fetch).toBe(1 + sent + 1);
    } finally {
      warn.mockRestore();
    }
  });

  it('drops a held fetch when init.signal aborts, rejects with its reason, and clears the pill', async () => {
    setConfig({ pace: ['timeline'] });
    const pace = trackPace();
    const { nextCursor, sent } = await exhaustFetchPacer('HomeTimeline', 'POST', { count: 20 });

    const controller = new AbortController();
    const addSpy = vi.spyOn(controller.signal, 'addEventListener');
    const removeSpy = vi.spyOn(controller.signal, 'removeEventListener');

    const heldPromise = window.fetch(apiUrl('HomeTimeline'), {
      method: 'POST',
      body: pageBody(nextCursor),
      signal: controller.signal,
    });
    expect(counts().fetch).toBe(sent);
    expect(pace.held).toEqual(['timeline']);
    expect(addSpy).toHaveBeenCalledWith('abort', expect.any(Function), { once: true });

    const reason = new DOMException('cancelled by router', 'AbortError');
    controller.abort(reason);
    await expect(heldPromise).rejects.toBe(reason);

    expect(counts().fetch).toBe(sent);
    expect(pace.cleared()).toBe(1);
    expect(removeSpy).toHaveBeenCalledWith('abort', expect.any(Function));

    // Releasing afterwards never sends the aborted request or emits a duplicate clear.
    send(events.paceRelease);
    await responseRead();
    expect(counts().fetch).toBe(sent);
    expect(pace.cleared()).toBe(1);
  });

  it('drops a held fetch when a Request signal aborts', async () => {
    setConfig({ pace: ['replies'] });
    const pace = trackPace();
    const { nextCursor, sent } = await exhaustFetchPacer('TweetDetail', 'GET', {
      focalTweetId: '77',
    });

    const controller = new AbortController();
    const req = new Request(apiUrl('TweetDetail', { focalTweetId: '77', cursor: nextCursor }), {
      method: 'GET',
      signal: controller.signal,
    });

    const heldPromise = window.fetch(req);
    expect(counts().fetch).toBe(sent);
    expect(pace.held).toEqual(['replies']);

    controller.abort();
    await expect(heldPromise).rejects.toBe(controller.signal.reason);
    expect(counts().fetch).toBe(sent);
    expect(pace.cleared()).toBe(1);
  });

  it('keeps other held fetches unaffected when one aborts, and removes listeners on release', async () => {
    setConfig({ pace: ['timeline'] });
    const pace = trackPace();
    const { nextCursor, sent } = await exhaustFetchPacer('HomeTimeline', 'POST', { count: 20 });

    const first = new AbortController();
    const second = new AbortController();
    const secondRemove = vi.spyOn(second.signal, 'removeEventListener');

    const p1 = window.fetch(apiUrl('HomeTimeline'), {
      method: 'POST',
      body: pageBody(nextCursor),
      signal: first.signal,
    });
    const p2 = window.fetch(apiUrl('HomeTimeline'), {
      method: 'POST',
      body: pageBody(nextCursor),
      signal: second.signal,
    });
    expect(counts().fetch).toBe(sent);
    expect(pace.held).toEqual(['timeline']);

    first.abort('first gone');
    await expect(p1).rejects.toBe('first gone');
    // Second request is still waiting, so the pill stays up.
    expect(pace.cleared()).toBe(0);
    expect(counts().fetch).toBe(sent);

    send(events.paceRelease);
    await p2;
    expect(counts().fetch).toBe(sent + 1);
    expect(pace.cleared()).toBe(1);
    expect(secondRemove).toHaveBeenCalledWith('abort', expect.any(Function));
  });

  it('never holds a fetch whose signal is already aborted', async () => {
    setConfig({ pace: ['timeline'] });
    const pace = trackPace();
    const { nextCursor, sent } = await exhaustFetchPacer('HomeTimeline', 'POST', { count: 20 });

    const controller = new AbortController();
    controller.abort('already aborted');
    fetchSpy.mockRejectedValueOnce(controller.signal.reason);

    await expect(
      window.fetch(apiUrl('HomeTimeline'), {
        method: 'POST',
        body: pageBody(nextCursor),
        signal: controller.signal,
      }),
    ).rejects.toBe('already aborted');

    expect(counts().fetch).toBe(sent + 1);
    expect(pace.held).toEqual([]);
    expect(pace.cleared()).toBe(0);
  });

  it('does not send a held fetch that X aborts right after pushState, and clears the pill', async () => {
    vi.useFakeTimers();
    try {
      setConfig({ pace: ['timeline'] });
      const pace = trackPace();
      const { nextCursor, sent } = await exhaustFetchPacer('HomeTimeline', 'POST', { count: 20 });

      const controller = new AbortController();
      const removeSpy = vi.spyOn(controller.signal, 'removeEventListener');
      const heldPromise = window.fetch(apiUrl('HomeTimeline'), {
        method: 'POST',
        body: pageBody(nextCursor),
        signal: controller.signal,
      });
      expect(pace.held).toEqual(['timeline']);
      expect(counts().fetch).toBe(sent);

      // X navigates away, then aborts the old page's fetch during unmount cleanup.
      history.pushState(null, '', '/alice/status/1');
      expect(pace.cleared()).toBe(1);
      expect(counts().fetch).toBe(sent);

      vi.advanceTimersByTime(20);
      controller.abort('unmounted');
      await expect(heldPromise).rejects.toBe('unmounted');

      vi.advanceTimersByTime(500);
      await responseRead();
      expect(counts().fetch).toBe(sent);
      expect(pace.cleared()).toBe(1);
      expect(removeSpy).toHaveBeenCalledWith('abort', expect.any(Function));
    } finally {
      history.replaceState(null, '', '/');
      vi.useRealTimers();
    }
  });

  it('still releases a held fetch after navigation if X never aborts it', async () => {
    vi.useFakeTimers();
    try {
      setConfig({ pace: ['timeline'] });
      const pace = trackPace();
      const { nextCursor, sent } = await exhaustFetchPacer('HomeTimeline', 'POST', { count: 20 });

      const controller = new AbortController();
      const removeSpy = vi.spyOn(controller.signal, 'removeEventListener');
      const heldPromise = window.fetch(apiUrl('HomeTimeline'), {
        method: 'POST',
        body: pageBody(nextCursor),
        signal: controller.signal,
      });
      expect(pace.held).toEqual(['timeline']);

      history.pushState(null, '', '/explore');
      expect(pace.cleared()).toBe(1);
      expect(counts().fetch).toBe(sent);

      vi.advanceTimersByTime(150);
      await heldPromise;
      expect(counts().fetch).toBe(sent + 1);
      expect(removeSpy).toHaveBeenCalledWith('abort', expect.any(Function));
    } finally {
      history.replaceState(null, '', '/');
      vi.useRealTimers();
    }
  });
});

describe('request hooks', () => {
  it('passes an unchanged GraphQL request through with identical URL and body', () => {
    const getUrl = graphqlUrl(
      'TweetDetail',
      { focalTweetId: '123', rankingMode: 'Relevance' },
      { features: '{"articles_preview_enabled":true}' },
    );
    const postUrl = graphqlUrl('HomeLatestTimeline');
    const postBody = JSON.stringify({
      variables: { count: 20, enableRanking: true },
      features: { rweb_video_screen_enabled: false },
      queryId: 'qid',
    });

    xhrRequest('GET', getUrl);
    xhrRequest('POST', postUrl, postBody);

    expect(counts()).toEqual({ open: 2, send: 2, fetch: 0 });
    expect(xhrOpen.mock.calls).toEqual([
      ['GET', getUrl],
      ['POST', postUrl],
    ]);
    expect(xhrSend.mock.calls).toEqual([[null], [postBody]]);
  });

  it('passes non-GraphQL XHR and fetch requests through untouched', async () => {
    setConfig({ followingRecent: true, repliesRanking: 'Recency', pace: ['timeline', 'replies'] });

    const xhrUrl =
      'https://x.com/i/api/1.1/jot/client_event.json?variables=%7B%22enableRanking%22%3Atrue%7D';
    const xhrBody = '{"variables":{"enableRanking":true,"rankingMode":"Relevance"}}';
    xhrRequest('POST', xhrUrl, xhrBody);

    const fetchUrl = 'https://abs.twimg.com/responsive-web/client-web/main.js';
    const fetchInit: RequestInit = { method: 'POST', body: xhrBody, headers: { 'x-test': '1' } };
    const fakeResponse = new Response('ok', { status: 200 });
    fetchSpy.mockResolvedValueOnce(fakeResponse);
    const result = await window.fetch(fetchUrl, fetchInit);

    expect(counts()).toEqual({ open: 1, send: 1, fetch: 1 });
    expect(xhrOpen.mock.calls[0]).toEqual(['POST', xhrUrl]);
    expect(xhrSend.mock.calls[0]).toEqual([xhrBody]);
    expect(fetchSpy.mock.calls[0]?.[0]).toBe(fetchUrl);
    expect(fetchSpy.mock.calls[0]?.[1]).toBe(fetchInit);
    expect(result).toBe(fakeResponse);
  });

  it('rewrites only enableRanking on Following timeline requests when followingRecent is on', () => {
    setConfig({ followingRecent: true });

    const getVars = { count: 20, enableRanking: true, includePromotedContent: true };
    const features = '{"rweb_video_screen_enabled":false}';
    xhrRequest('GET', graphqlUrl('HomeLatestTimeline', getVars, { features }));

    const sentUrl = new URL(String(xhrOpen.mock.calls[0]?.[1]));
    expect(`${sentUrl.origin}${sentUrl.pathname}`).toBe(
      'https://x.com/i/api/graphql/qid/HomeLatestTimeline',
    );
    expect([...sentUrl.searchParams.keys()]).toEqual(['variables', 'features']);
    expect(JSON.parse(sentUrl.searchParams.get('variables') ?? '{}')).toEqual({
      ...getVars,
      enableRanking: false,
    });
    expect(sentUrl.searchParams.get('features')).toBe(features);
    expect(xhrSend.mock.calls[0]).toEqual([null]);

    const postUrl = graphqlUrl('HomeLatestTimeline');
    const postPayload = {
      variables: { count: 20, enableRanking: true, requestContext: 'launch' },
      features: { responsive_web_edit_tweet_api_enabled: true },
      queryId: 'qid',
    };
    xhrRequest('POST', postUrl, JSON.stringify(postPayload));

    expect(counts()).toEqual({ open: 2, send: 2, fetch: 0 });
    expect(xhrOpen.mock.calls[1]).toEqual(['POST', postUrl]);
    expect(JSON.parse(String(xhrSend.mock.calls[1]?.[0]))).toEqual({
      ...postPayload,
      variables: { ...postPayload.variables, enableRanking: false },
    });
  });

  it('rewrites only rankingMode on TweetDetail requests when repliesRanking is set', () => {
    setConfig({ repliesRanking: 'Recency' });

    const variables = {
      focalTweetId: '987654321',
      rankingMode: 'Relevance',
      includePromotedContent: true,
    };
    const features = '{"articles_preview_enabled":true}';
    const fieldToggles = '{"withArticlePlainText":false}';
    xhrRequest('GET', graphqlUrl('TweetDetail', variables, { features, fieldToggles }));

    const sentUrl = new URL(String(xhrOpen.mock.calls[0]?.[1]));
    expect(counts()).toEqual({ open: 1, send: 1, fetch: 0 });
    expect(`${sentUrl.origin}${sentUrl.pathname}`).toBe(
      'https://x.com/i/api/graphql/qid/TweetDetail',
    );
    expect([...sentUrl.searchParams.keys()]).toEqual(['variables', 'features', 'fieldToggles']);
    expect(JSON.parse(sentUrl.searchParams.get('variables') ?? '{}')).toEqual({
      ...variables,
      rankingMode: 'Recency',
    });
    expect(sentUrl.searchParams.get('features')).toBe(features);
    expect(sentUrl.searchParams.get('fieldToggles')).toBe(fieldToggles);
    expect(xhrSend.mock.calls[0]).toEqual([null]);
  });

  it('holds a known-cursor next-page request past the limit and sends it once on release', () => {
    setConfig({ pace: ['timeline'] });
    const pace = trackPace();

    const { nextCursor, sent } = exhaustPacer();
    expect(counts()).toEqual({ open: sent, send: sent, fetch: 0 });
    expect(pace.held).toEqual([]);

    const heldBody = pageBody(nextCursor);
    const heldXhr = xhrRequest('POST', graphqlUrl('HomeTimeline'), heldBody);
    expect(counts()).toEqual({ open: sent + 1, send: sent, fetch: 0 });
    expect(pace.held).toEqual(['timeline']);

    send(events.paceRelease);
    expect(counts()).toEqual({ open: sent + 1, send: sent + 1, fetch: 0 });
    expect(xhrSend.mock.calls[sent]).toEqual([heldBody]);
    expect(xhrSend.mock.contexts[sent]).toBe(heldXhr);
    expect(pace.cleared()).toBe(1);

    send(events.paceRelease);
    expect(counts()).toEqual({ open: sent + 1, send: sent + 1, fetch: 0 });
  });

  it('never holds a request whose cursor is not a known bottom cursor', () => {
    setConfig({ pace: ['timeline'] });
    const pace = trackPace();
    const { sent } = exhaustPacer();

    const body = pageBody('cursor-never-returned-by-x');
    xhrRequest('POST', graphqlUrl('HomeTimeline'), body);

    expect(counts()).toEqual({ open: sent + 1, send: sent + 1, fetch: 0 });
    expect(xhrSend.mock.calls[sent]).toEqual([body]);
    expect(pace.held).toEqual([]);
  });

  it('reads timelines it has no name for', () => {
    const tweets: TweetMeta[][] = [];
    receive<TweetMeta[]>(events.tweets, (batch) => tweets.push(batch), scope.signal);
    deliver(xhrRequest('GET', graphqlUrl('SomeNewListTimeline')), {
      __typename: 'Tweet',
      rest_id: '1900000000000000001',
      core: {
        user_results: {
          result: { __typename: 'User', rest_id: '7', core: { screen_name: 'ada' } },
        },
      },
      legacy: { full_text: 'hello' },
    });
    expect(tweets.flat().map((t) => t.handle)).toEqual(['ada']);
  });

  it('releases a held request when the config changes', () => {
    setConfig({ pace: ['timeline'] });
    const pace = trackPace();
    const { nextCursor, sent } = exhaustPacer();

    const heldBody = pageBody(nextCursor);
    const heldXhr = xhrRequest('POST', graphqlUrl('HomeTimeline'), heldBody);
    expect(counts()).toEqual({ open: sent + 1, send: sent, fetch: 0 });
    expect(pace.held).toEqual(['timeline']);

    setConfig({ pace: [] });
    expect(counts()).toEqual({ open: sent + 1, send: sent + 1, fetch: 0 });
    expect(xhrSend.mock.calls[sent]).toEqual([heldBody]);
    expect(xhrSend.mock.contexts[sent]).toBe(heldXhr);
    expect(pace.cleared()).toBe(1);

    send(events.paceRelease);
    expect(counts()).toEqual({ open: sent + 1, send: sent + 1, fetch: 0 });
  });

  it('never originates a request of its own', async () => {
    expect(callsAtInstall).toEqual({ open: 0, send: 0, fetch: 0 });

    setConfig({
      followingRecent: true,
      repliesRanking: 'Likes',
      pace: ['timeline', 'replies', 'search'],
      expandPosts: 2,
      markdown: true,
    });
    send(events.paceRelease);
    send(events.replyView, true);
    send(events.replyView, false);
    send(events.markdownAsk, { id: '42', build: true });
    history.pushState(null, '', '/home');
    history.replaceState(null, '', '/explore');
    window.dispatchEvent(new PopStateEvent('popstate'));
    expect(counts()).toEqual({ open: 0, send: 0, fetch: 0 });

    deliver(
      xhrRequest(
        'POST',
        graphqlUrl('HomeLatestTimeline'),
        JSON.stringify({ variables: { count: 20, enableRanking: true } }),
      ),
      bottomCursor(`originate-${++cursorRun}`),
    );
    deliver(
      xhrRequest('GET', graphqlUrl('TweetDetail', { focalTweetId: '1', rankingMode: 'Relevance' })),
      { data: {} },
    );
    xhrRequest('GET', 'https://x.com/i/api/1.1/help/settings.json');

    fetchSpy.mockResolvedValueOnce(
      new Response(JSON.stringify(bottomCursor(`originate-fetch-${cursorRun}`)), { status: 200 }),
    );
    await window.fetch(graphqlUrl('HomeTimeline', { count: 20 }));
    await window.fetch('https://x.com/i/api/1.1/jot/client_event.json');
    await Promise.resolve();

    send(events.paceRelease);
    setConfig({});
    history.replaceState(null, '', '/');

    expect(counts()).toEqual({ open: 3, send: 3, fetch: 2 });
  });

  it('drops a held XHR when X aborts it or aborts right after navigation, and sends it if X never aborts', () => {
    vi.useFakeTimers();
    try {
      setConfig({ pace: ['timeline'] });
      const pace = trackPace();
      const url = graphqlUrl('HomeTimeline');

      // Direct abort drops the held XHR and clears the pill.
      const first = exhaustPacer();
      const abortedDirectly = xhrRequest('POST', url, pageBody(first.nextCursor));
      expect(counts().send).toBe(first.sent);
      expect(pace.held).toEqual(['timeline']);

      abortedDirectly.abort();
      expect(xhrAbort).toHaveBeenCalledTimes(1);
      expect(pace.cleared()).toBe(1);
      send(events.paceRelease);
      expect(counts().send).toBe(first.sent);

      // Abort right after navigation drops the held XHR.
      const second = exhaustPacer();
      const sentBeforeNavAbort = counts().send;
      const abortedOnNav = xhrRequest('POST', url, pageBody(second.nextCursor));
      expect(pace.held).toEqual(['timeline', 'timeline']);

      history.pushState(null, '', '/explore');
      expect(pace.cleared()).toBe(2);
      expect(counts().send).toBe(sentBeforeNavAbort);

      vi.advanceTimersByTime(20);
      abortedOnNav.abort();
      vi.advanceTimersByTime(500);
      expect(counts().send).toBe(sentBeforeNavAbort);

      // Navigate away without aborting: sent once after grace.
      history.pushState(null, '', '/home');
      const third = exhaustPacer();
      const sentBeforeNavSend = counts().send;
      const sentOnNav = xhrRequest('POST', url, pageBody(third.nextCursor));
      expect(counts().send).toBe(sentBeforeNavSend);

      history.pushState(null, '', '/notifications');
      expect(counts().send).toBe(sentBeforeNavSend);
      vi.advanceTimersByTime(150);
      expect(counts().send).toBe(sentBeforeNavSend + 1);
      expect(xhrSend.mock.contexts[sentBeforeNavSend]).toBe(sentOnNav);
      history.replaceState(null, '', '/');
    } finally {
      vi.useRealTimers();
    }
  });

  it('resets per-request state when an XHR is reused for an unrelated URL', () => {
    setConfig({ pace: ['timeline'] });
    const pace = trackPace();
    const { nextCursor, sent } = exhaustPacer();

    // Hold a HomeTimeline request on a reusable XHR object.
    const xhr = xhrRequest('POST', graphqlUrl('HomeTimeline'), pageBody(nextCursor));
    expect(counts().send).toBe(sent);
    expect(pace.held).toEqual(['timeline']);

    // Reuse the same XHR for a non-GraphQL URL: must clear the old hold and go straight through.
    const otherUrl = 'https://x.com/i/api/1.1/jot/client_event.json';
    xhr.open('POST', otherUrl);
    xhr.send('{"ok":true}');
    expect(counts().send).toBe(sent + 1);
    expect(pace.cleared()).toBe(1);

    // Loading a response on the reused non-GraphQL XHR must not report tweets from earlier listeners.
    const tweets: TweetMeta[] = [];
    receive<TweetMeta[]>(events.tweets, (batch) => tweets.push(...batch), scope.signal);
    deliver(xhr, { data: { item: sampleTweet('9900') } });
    expect(tweets).toEqual([]);

    // Reusing the same XHR for another GraphQL operation must only report the new operation once.
    xhr.open('POST', graphqlUrl('HomeTimeline'));
    xhr.send(pageBody());
    deliver(xhr, { data: { item: sampleTweet('9901') } });
    expect(tweets.map((t) => t.id)).toEqual(['9901']);
  });

  it('drops an XHR or fetch aborted synchronously during paceHeld dispatch', async () => {
    setConfig({ pace: ['timeline'] });
    const xhrRun = exhaustPacer();

    // XHR path: abort inside the synchronous paceHeld listener.
    const xhr = new XMLHttpRequest();
    xhr.open('POST', graphqlUrl('HomeTimeline'));
    let cleared = 0;
    const xhrScope = new AbortController();
    receive(events.paceHeld, () => xhr.abort(), xhrScope.signal);
    receive(events.paceCleared, () => cleared++, xhrScope.signal);

    xhr.send(pageBody(xhrRun.nextCursor));
    xhrScope.abort();

    expect(counts().send).toBe(xhrRun.sent);
    expect(cleared).toBe(1);
    send(events.paceRelease);
    expect(counts().send).toBe(xhrRun.sent);

    // Fetch path: abort inside the synchronous paceHeld listener.
    const { nextCursor, sent } = await exhaustFetchPacer('HomeTimeline', 'POST', { count: 20 });
    const controller = new AbortController();
    const fetchScope = new AbortController();
    let fetchCleared = 0;
    receive(events.paceHeld, () => controller.abort('aborted-on-notice'), fetchScope.signal);
    receive(events.paceCleared, () => fetchCleared++, fetchScope.signal);

    const heldFetch = window.fetch(apiUrl('HomeTimeline'), {
      method: 'POST',
      body: pageBody(nextCursor),
      signal: controller.signal,
    });
    fetchScope.abort();

    await expect(heldFetch).rejects.toBe('aborted-on-notice');
    expect(counts().fetch).toBe(sent);
    expect(fetchCleared).toBe(1);
    send(events.paceRelease);
    await responseRead();
    expect(counts().fetch).toBe(sent);
  });

  it('releases ordinary pacing holds on any config update even when the surface stays paced', () => {
    setConfig({ pace: ['timeline'] });
    const pace = trackPace();

    // Exhaust For you's pacer and hold a For you request.
    const { nextCursor, sent } = exhaustPacer();
    const heldForYou = xhrRequest('POST', graphqlUrl('HomeTimeline'), pageBody(nextCursor));
    expect(counts().send).toBe(sent);
    expect(pace.held).toEqual(['timeline']);

    // Unrelated config change (timeline still in pace): ordinary pacing releases, as at f3e91e3.
    setConfig({ pace: ['timeline'], markdown: true });
    expect(counts().send).toBe(sent + 1);
    expect(xhrSend.mock.contexts[sent]).toBe(heldForYou);
    expect(pace.cleared()).toBe(1);
  });

  it('resets expanded long-post caches when an XHR is reused in both text and JSON modes', () => {
    setConfig({ expandPosts: 2 });
    const longPost = (prefix: string) => {
      const start = `${prefix} ${'word '.repeat(24)}`.trim();
      const full = `${start} and the rest of the post`;
      return {
        data: {
          tweet: {
            __typename: 'Tweet',
            rest_id: '100',
            legacy: {
              full_text: `${start}…`,
              display_text_range: [0, start.length + 1],
              entities: {},
            },
            note_tweet: {
              note_tweet_results: {
                result: { text: full, entity_set: {} },
              },
            },
          },
        },
      };
    };

    // Text mode: first request expands, non-GraphQL reuse returns raw text, second GraphQL expands fresh.
    const textXhr = new XMLHttpRequest();
    textXhr.open('POST', graphqlUrl('HomeTimeline'));
    textXhr.send(pageBody());
    deliver(textXhr, longPost('first'));
    expect(JSON.parse(textXhr.responseText).data.tweet.legacy.full_text).toContain('first');
    expect(JSON.parse(textXhr.responseText).data.tweet.legacy.full_text).toContain(
      'and the rest of the post',
    );
    expect(JSON.parse(textXhr.responseText).data.tweet.note_tweet).toBeUndefined();

    textXhr.open('GET', 'https://x.com/i/api/1.1/jot/client_event.json');
    textXhr.send(null);
    deliver(textXhr, { ok: 'plain' });
    expect(textXhr.responseText).toBe('{"ok":"plain"}');
    expect(textXhr.response).toBe('{"ok":"plain"}');

    textXhr.open('POST', graphqlUrl('HomeTimeline'));
    textXhr.send(pageBody());
    deliver(textXhr, longPost('second'));
    expect(JSON.parse(textXhr.responseText).data.tweet.legacy.full_text).toContain('second');
    expect(JSON.parse(textXhr.responseText).data.tweet.legacy.full_text).toContain(
      'and the rest of the post',
    );

    // JSON mode: same reuse sequence with responseType = 'json'.
    const jsonXhr = new XMLHttpRequest();
    jsonXhr.responseType = 'json';
    jsonXhr.open('POST', graphqlUrl('HomeTimeline'));
    jsonXhr.send(pageBody());
    deliver(jsonXhr, longPost('alpha'));
    expect(
      (jsonXhr.response as { data: { tweet: { legacy: { full_text: string } } } }).data.tweet.legacy
        .full_text,
    ).toContain('alpha');
    expect(
      (jsonXhr.response as { data: { tweet: { note_tweet?: unknown } } }).data.tweet.note_tweet,
    ).toBeUndefined();

    jsonXhr.open('GET', 'https://x.com/i/api/1.1/jot/client_event.json');
    jsonXhr.send(null);
    deliver(jsonXhr, { ok: 'json-plain' });
    expect(jsonXhr.response).toEqual({ ok: 'json-plain' });

    jsonXhr.open('POST', graphqlUrl('HomeTimeline'));
    jsonXhr.send(pageBody());
    deliver(jsonXhr, longPost('beta'));
    expect(
      (jsonXhr.response as { data: { tweet: { legacy: { full_text: string } } } }).data.tweet.legacy
        .full_text,
    ).toContain('beta');
    expect(
      (jsonXhr.response as { data: { tweet: { note_tweet?: unknown } } }).data.tweet.note_tweet,
    ).toBeUndefined();
  });
});

describe('reply view holds loading at once', () => {
  const POST_PATH = '/alice/status/500';

  const cursorItem = (cursorType: string, value: string) => ({
    __typename: 'TimelineTimelineCursor',
    cursorType,
    value,
  });

  const detailUrl = (opts: { focalTweetId?: string; cursor?: string } = {}) =>
    graphqlUrl('TweetDetail', {
      ...(opts.focalTweetId !== undefined ? { focalTweetId: opts.focalTweetId } : {}),
      ...(opts.cursor ? { cursor: opts.cursor } : {}),
      rankingMode: 'Relevance',
    });

  const detailPage = (bottom: string, extra: Array<{ type: string; value: string }> = []) => ({
    data: {
      entries: [...extra.map((c) => cursorItem(c.type, c.value)), bottomCursor(bottom)],
    },
  });

  beforeEach(() => {
    history.pushState(null, '', POST_PATH);
    xhrOpen.mockClear();
    xhrSend.mockClear();
    xhrAbort.mockClear();
  });

  afterEach(() => {
    send(events.replyView, false);
    history.replaceState(null, '', '/');
  });

  it('holds TweetDetail Bottom-cursor requests at once even right after a click, sends once on release, and holds the next page again', () => {
    vi.useFakeTimers();
    vi.setSystemTime(Date.now() - 10_000);
    try {
      setConfig({ pace: ['replies'] });
      const pace = trackPace();
      const prefix = `rv-${++cursorRun}`;

      // Page 1 loads with no cursor and returns a Bottom cursor.
      deliver(xhrRequest('GET', detailUrl({ focalTweetId: '500' })), detailPage(`${prefix}-1`));
      expect(counts().send).toBe(1);

      // Turning the view on (including the click's pointerdown inside pacer's graceMs) holds
      // the very next Bottom-cursor load at once: zero free loads.
      document.dispatchEvent(new Event('pointerdown'));
      send(events.replyView, true);

      const page2Url = detailUrl({ focalTweetId: '500', cursor: `${prefix}-1` });
      const page2 = xhrRequest('GET', page2Url);
      expect(counts()).toEqual({ open: 2, send: 1, fetch: 0 });
      expect(pace.held).toEqual(['replies']);

      // Pressing "Show more replies" sends page 2 once, unchanged, and clears the pill.
      document.dispatchEvent(new Event('pointerdown'));
      send(events.paceRelease);
      expect(counts()).toEqual({ open: 2, send: 2, fetch: 0 });
      expect(xhrOpen.mock.calls[1]).toEqual(['GET', page2Url]);
      expect(xhrSend.mock.contexts[1]).toBe(page2);
      expect(pace.cleared()).toBe(1);

      // Repeated release never sends page 2 again.
      send(events.paceRelease);
      expect(counts().send).toBe(2);

      // Page 2 returns a new Bottom cursor; X's next automatic load (still inside click grace!)
      // is held again immediately.
      deliver(page2, detailPage(`${prefix}-2`));
      const page3Body = JSON.stringify({
        variables: { focalTweetId: '500', cursor: `${prefix}-2` },
        queryId: 'qid',
      });
      const page3 = xhrRequest('POST', graphqlUrl('TweetDetail'), page3Body);
      expect(counts()).toEqual({ open: 3, send: 2, fetch: 0 });
      expect(pace.held).toEqual(['replies', 'replies']);

      // Release sends page 3 once with its body intact.
      send(events.paceRelease);
      expect(counts().send).toBe(3);
      expect(xhrSend.mock.calls[2]).toEqual([page3Body]);
      expect(xhrSend.mock.contexts[2]).toBe(page3);
      expect(pace.cleared()).toBe(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it('never holds X’s own ShowMore / ShowMoreThreads / Top cursors or first-page loads while the view is on', () => {
    setConfig({ pace: ['replies'] });
    const pace = trackPace();
    const prefix = `rv-btns-${++cursorRun}`;

    deliver(
      xhrRequest('GET', detailUrl({ focalTweetId: '500' })),
      detailPage(`${prefix}-bottom`, [
        { type: 'Top', value: `${prefix}-top` },
        { type: 'Gap', value: `${prefix}-gap` },
        { type: 'ShowMore', value: `${prefix}-more` },
        { type: 'ShowMoreThreads', value: `${prefix}-threads` },
        { type: 'SecondRepliesSection', value: `${prefix}-second` },
      ]),
    );
    send(events.replyView, true);

    // None of X's own buttons or cursor-less loads are held.
    xhrRequest('GET', detailUrl({ focalTweetId: '500' }));
    xhrRequest('GET', detailUrl({ focalTweetId: '500', cursor: `${prefix}-top` }));
    xhrRequest('GET', detailUrl({ focalTweetId: '500', cursor: `${prefix}-gap` }));
    xhrRequest('GET', detailUrl({ focalTweetId: '500', cursor: `${prefix}-more` }));
    xhrRequest('GET', detailUrl({ focalTweetId: '500', cursor: `${prefix}-threads` }));
    xhrRequest('GET', detailUrl({ focalTweetId: '500', cursor: `${prefix}-second` }));
    xhrRequest('GET', detailUrl({ focalTweetId: '500', cursor: `${prefix}-unknown` }));
    expect(counts().send).toBe(8);
    expect(pace.held).toEqual([]);

    // The Bottom cursor IS held.
    xhrRequest('GET', detailUrl({ focalTweetId: '500', cursor: `${prefix}-bottom` }));
    expect(counts().send).toBe(8);
    expect(pace.held).toEqual(['replies']);

    send(events.paceRelease);
    expect(counts().send).toBe(9);
  });

  it('leaves ordinary reply pacing, other surfaces, non-status routes, and other posts untouched', () => {
    setConfig({ pace: ['replies', 'timeline', 'search'] });
    const pace = trackPace();
    const prefix = `rv-iso-${++cursorRun}`;

    // View is off by default: ordinary reply pacing allows `limit` automatic loads before holding.
    deliver(xhrRequest('GET', detailUrl({ focalTweetId: '500' })), detailPage(`${prefix}-0`));
    for (let i = 0; i < defaultPacerOptions.limit; i++) {
      deliver(
        xhrRequest('GET', detailUrl({ focalTweetId: '500', cursor: `${prefix}-${i}` })),
        detailPage(`${prefix}-${i + 1}`),
      );
    }
    expect(counts().send).toBe(1 + defaultPacerOptions.limit);
    expect(pace.held).toEqual([]);

    // Past the limit, ordinary pacing holds.
    xhrRequest(
      'GET',
      detailUrl({ focalTweetId: '500', cursor: `${prefix}-${defaultPacerOptions.limit}` }),
    );
    expect(pace.held).toEqual(['replies']);
    send(events.paceRelease);
    expect(pace.cleared()).toBe(1);

    // With the view ON for post 500: other surfaces and TweetDetail for another post go straight through.
    send(events.replyView, true);
    const before = counts().send;
    for (const op of ['HomeTimeline', 'HomeLatestTimeline', 'SearchTimeline']) {
      const opUrl = graphqlUrl(op);
      deliver(xhrRequest('POST', opUrl, pageBody()), bottomCursor(`${prefix}-${op}`));
      xhrRequest('POST', opUrl, pageBody(`${prefix}-${op}`));
    }
    // TweetDetail for a different focal post on the same page isn't held for post 500's view.
    deliver(xhrRequest('GET', detailUrl({ focalTweetId: '999' })), detailPage(`${prefix}-other`));
    xhrRequest('GET', detailUrl({ focalTweetId: '999', cursor: `${prefix}-other` }));

    expect(counts().send).toBe(before + 8);
    expect(pace.held).toEqual(['replies']);

    // Off a status route, replyView never holds TweetDetail even if re-sent.
    history.pushState(null, '', '/home');
    send(events.replyView, true);
    const beforeOffRoute = counts().send;
    deliver(xhrRequest('GET', detailUrl({ focalTweetId: '500' })), detailPage(`${prefix}-off`));
    xhrRequest('GET', detailUrl({ focalTweetId: '500', cursor: `${prefix}-off` }));
    expect(counts().send).toBe(beforeOffRoute + 2);
  });

  it('sends a request held only for the view once on view-off and hands off to ordinary pacing with a fresh window', () => {
    setConfig({ pace: ['replies'] });
    const pace = trackPace();
    const prefix = `rv-off-${++cursorRun}`;

    // Use 3 of the 4 ordinary pacing loads before turning the view on.
    deliver(xhrRequest('GET', detailUrl({ focalTweetId: '500' })), detailPage(`${prefix}-0`));
    for (let i = 0; i < defaultPacerOptions.limit - 1; i++) {
      deliver(
        xhrRequest('GET', detailUrl({ focalTweetId: '500', cursor: `${prefix}-${i}` })),
        detailPage(`${prefix}-${i + 1}`),
      );
    }
    const beforeView = counts().send;

    send(events.replyView, true);
    const heldXhr = xhrRequest(
      'GET',
      detailUrl({ focalTweetId: '500', cursor: `${prefix}-${defaultPacerOptions.limit - 1}` }),
    );
    expect(counts().send).toBe(beforeView);
    expect(pace.held).toEqual(['replies']);

    // Turn the view OFF ("show all"): the held request goes out once and clears the pill.
    send(events.replyView, false);
    expect(counts().send).toBe(beforeView + 1);
    expect(xhrSend.mock.contexts[beforeView]).toBe(heldXhr);
    expect(pace.cleared()).toBe(1);

    // Repeating view-off never resends it. Do NOT send paceRelease here so we verify view-off
    // itself reset the pacer to a fresh window.
    send(events.replyView, false);
    expect(counts().send).toBe(beforeView + 1);

    // Ordinary pacing took over from a fresh window: a full `limit` automatic loads pass before holding.
    deliver(heldXhr, detailPage(`${prefix}-after-0`));
    for (let i = 0; i < defaultPacerOptions.limit; i++) {
      deliver(
        xhrRequest('GET', detailUrl({ focalTweetId: '500', cursor: `${prefix}-after-${i}` })),
        detailPage(`${prefix}-after-${i + 1}`),
      );
    }
    expect(counts().send).toBe(beforeView + 1 + defaultPacerOptions.limit);
    expect(pace.held).toEqual(['replies']);

    // Next load after the fresh window is full IS held by ordinary pacing.
    xhrRequest(
      'GET',
      detailUrl({ focalTweetId: '500', cursor: `${prefix}-after-${defaultPacerOptions.limit}` }),
    );
    expect(pace.held).toEqual(['replies', 'replies']);
    send(events.paceRelease);
    expect(pace.cleared()).toBe(2);
  });

  it('keeps other reasons intact when reply-view or config releases, and never holds or sends a doubly-held request twice', () => {
    setConfig({ pace: ['replies'] });
    const pace = trackPace();
    const prefix = `rv-multi-${++cursorRun}`;

    const exhaustReplies = (tag: string) => {
      deliver(xhrRequest('GET', detailUrl({ focalTweetId: '500' })), detailPage(`${tag}-0`));
      for (let i = 0; i < defaultPacerOptions.limit; i++) {
        deliver(
          xhrRequest('GET', detailUrl({ focalTweetId: '500', cursor: `${tag}-${i}` })),
          detailPage(`${tag}-${i + 1}`),
        );
      }
      return `${tag}-${defaultPacerOptions.limit}`;
    };

    // Case 1: both burst pacing and reply-view want the same request.
    // An unrelated config update releases 'pace', leaving the 'reply-view' hold intact.
    const c1 = exhaustReplies(`${prefix}-a`);
    send(events.replyView, true);
    const before1 = counts().send;
    const held1 = xhrRequest('GET', detailUrl({ focalTweetId: '500', cursor: c1 }));
    expect(counts().send).toBe(before1);
    expect(pace.held).toEqual(['replies']);

    setConfig({ pace: ['replies'], markdown: true });
    expect(counts().send).toBe(before1); // Still held for reply-view.
    expect(pace.cleared()).toBe(0);

    // Now turning the view off releases it once.
    send(events.replyView, false);
    expect(counts().send).toBe(before1 + 1);
    expect(xhrSend.mock.contexts[before1]).toBe(held1);
    expect(pace.cleared()).toBe(1);

    // Case 2: turning the view off while 'pace' also holds the same request keeps 'pace' holding it.
    const c2 = exhaustReplies(`${prefix}-b`);
    send(events.replyView, true);
    const before2 = counts().send;
    const held2 = xhrRequest('GET', detailUrl({ focalTweetId: '500', cursor: c2 }));
    expect(counts().send).toBe(before2);

    send(events.replyView, false);
    expect(counts().send).toBe(before2); // Still held for burst pacing.
    expect(pace.cleared()).toBe(1);

    send(events.paceRelease);
    expect(counts().send).toBe(before2 + 1);
    expect(xhrSend.mock.contexts[before2]).toBe(held2);
    expect(pace.cleared()).toBe(2);

    // Case 3: a redundant replyView: false while off never resets an unrelated pacer window.
    history.pushState(null, '', '/home');
    setConfig({ pace: ['timeline'] });
    const { nextCursor, sent } = exhaustPacer();
    const beforeFalse = counts().send;
    send(events.replyView, false);
    xhrRequest('POST', graphqlUrl('HomeTimeline'), pageBody(nextCursor));
    expect(counts().send).toBe(beforeFalse); // Still held by Home's exhausted pacer.
    expect(sent).toBeGreaterThan(0);
    send(events.paceRelease);
    expect(counts().send).toBe(beforeFalse + 1);
  });

  it('drops aborted reply-view holds, clears state on navigation, and keeps surviving holds up', () => {
    vi.useFakeTimers();
    try {
      setConfig({ pace: ['replies'] });
      const pace = trackPace();
      const prefix = `rv-abort-${++cursorRun}`;

      deliver(xhrRequest('GET', detailUrl({ focalTweetId: '500' })), detailPage(`${prefix}-1`));
      send(events.replyView, true);

      // Hold two requests; aborting the first drops it while keeping the second and the pill up.
      const first = xhrRequest('GET', detailUrl({ focalTweetId: '500', cursor: `${prefix}-1` }));
      const second = xhrRequest('GET', detailUrl({ focalTweetId: '500', cursor: `${prefix}-1` }));
      expect(counts().send).toBe(1);
      expect(pace.held).toEqual(['replies']);

      first.abort();
      expect(pace.cleared()).toBe(0);
      expect(counts().send).toBe(1);

      send(events.replyView, false);
      expect(counts().send).toBe(2);
      expect(xhrSend.mock.contexts[1]).toBe(second);
      expect(pace.cleared()).toBe(1);

      // Abort synchronously inside paceHeld dispatch: never sent on release.
      send(events.replyView, true);
      const syncXhr = new XMLHttpRequest();
      syncXhr.open('GET', detailUrl({ focalTweetId: '500', cursor: `${prefix}-1` }));
      const abortScope = new AbortController();
      receive(events.paceHeld, () => syncXhr.abort(), abortScope.signal);
      syncXhr.send(null);
      abortScope.abort();
      send(events.paceRelease);
      expect(counts().send).toBe(2);

      // Navigation clears replyView (and drops a hold aborted during navigation grace).
      const navXhr = xhrRequest('GET', detailUrl({ focalTweetId: '500', cursor: `${prefix}-1` }));
      expect(counts().send).toBe(2);
      history.pushState(null, '', '/bob/status/600');
      expect(counts().send).toBe(2);
      vi.advanceTimersByTime(20);
      navXhr.abort();
      vi.advanceTimersByTime(500);
      expect(counts().send).toBe(2);

      // On the new post, replyView is false until the feature turns it on again.
      deliver(xhrRequest('GET', detailUrl({ focalTweetId: '600' })), detailPage(`${prefix}-600`));
      xhrRequest('GET', detailUrl({ focalTweetId: '600', cursor: `${prefix}-600` }));
      expect(counts().send).toBe(4);
    } finally {
      vi.useRealTimers();
    }
  });

  it.each(['content-first', 'page-first'] as const)(
    'keeps held requests and the view flag across same-post sub-routes and back (%s)',
    (order) => {
      vi.useFakeTimers();
      try {
        setConfig({ pace: ['replies'] });
        const pace = trackPace();
        const prefix = `rv-sub-${order}-${++cursorRun}`;

        deliver(xhrRequest('GET', detailUrl({ focalTweetId: '500' })), detailPage(`${prefix}-1`));
        send(events.replyView, true);

        const heldXhr = xhrRequest(
          'GET',
          detailUrl({ focalTweetId: '500', cursor: `${prefix}-1` }),
        );
        expect(counts().send).toBe(1);
        expect(pace.held).toEqual(['replies']);

        // Open photo and video sub-routes on the same post via pushState.
        for (const sub of ['/photo/1', '/video/1']) {
          history.pushState(null, '', `${POST_PATH}${sub}`);
          vi.advanceTimersByTime(500);
          expect(counts().send).toBe(1);
          expect(pace.cleared()).toBe(0);
        }

        // Navigate back to the post via popstate in either listener order:
        // - content-first: even if a listener sent replyView: true before page's popstate,
        //   page's popstate must not clear the flag or release the hold.
        // - page-first: page's popstate keeps the flag and hold on its own with no re-send.
        originals.replaceState.call(history, null, '', POST_PATH);
        if (order === 'content-first') {
          send(events.replyView, true);
          window.dispatchEvent(new PopStateEvent('popstate'));
        } else {
          window.dispatchEvent(new PopStateEvent('popstate'));
        }
        vi.advanceTimersByTime(500);
        expect(counts().send).toBe(1);
        expect(pace.cleared()).toBe(0);

        // Releasing sends the surviving held request once, and the next automatic page is still held.
        send(events.paceRelease);
        expect(counts().send).toBe(2);
        expect(xhrSend.mock.contexts[1]).toBe(heldXhr);
        expect(pace.cleared()).toBe(1);

        deliver(heldXhr, detailPage(`${prefix}-2`));
        xhrRequest('GET', detailUrl({ focalTweetId: '500', cursor: `${prefix}-2` }));
        expect(counts().send).toBe(2);
        expect(pace.held).toEqual(['replies', 'replies']);

        send(events.paceRelease);
        expect(counts().send).toBe(3);
      } finally {
        vi.useRealTimers();
      }
    },
  );

  it.each(['content-first', 'page-first'] as const)(
    'handles real popstate departure with abort grace and sends at most once (%s)',
    (order) => {
      vi.useFakeTimers();
      try {
        setConfig({ pace: ['replies'] });
        const pace = trackPace();
        const prefix = `rv-dep-${order}-${++cursorRun}`;

        const depart = (dest: string) => {
          originals.replaceState.call(history, null, '', dest);
          if (order === 'content-first') {
            send(events.replyView, false);
            window.dispatchEvent(new PopStateEvent('popstate'));
          } else {
            window.dispatchEvent(new PopStateEvent('popstate'));
            send(events.replyView, false);
          }
        };

        // Case 1: X aborts the held request during navigation grace -> never sent.
        deliver(xhrRequest('GET', detailUrl({ focalTweetId: '500' })), detailPage(`${prefix}-1`));
        send(events.replyView, true);
        const abortedXhr = xhrRequest(
          'GET',
          detailUrl({ focalTweetId: '500', cursor: `${prefix}-1` }),
        );
        expect(counts().send).toBe(1);
        expect(pace.held).toEqual(['replies']);

        depart('/bob/status/600');
        expect(counts().send).toBe(1);
        expect(pace.cleared()).toBe(1);

        vi.advanceTimersByTime(20);
        abortedXhr.abort();
        vi.advanceTimersByTime(500);
        expect(counts().send).toBe(1);

        // On the new post, replyView is false until turned on again.
        deliver(xhrRequest('GET', detailUrl({ focalTweetId: '600' })), detailPage(`${prefix}-2`));
        xhrRequest('GET', detailUrl({ focalTweetId: '600', cursor: `${prefix}-2` }));
        expect(counts().send).toBe(3);

        // Case 2: X never aborts after departing to another page -> sent once after grace.
        send(events.replyView, true);
        const unAbortedXhr = xhrRequest(
          'GET',
          detailUrl({ focalTweetId: '600', cursor: `${prefix}-2` }),
        );
        expect(counts().send).toBe(3);

        depart('/home');
        expect(counts().send).toBe(3);
        expect(pace.cleared()).toBe(2);

        vi.advanceTimersByTime(150);
        expect(counts().send).toBe(4);
        expect(xhrSend.mock.contexts[3]).toBe(unAbortedXhr);

        // Repeated release/advance never sends it a second time.
        send(events.paceRelease);
        vi.advanceTimersByTime(500);
        expect(counts().send).toBe(4);
      } finally {
        vi.useRealTimers();
      }
    },
  );

  it('adds reply-view to an already-held pace request for this post so a config update cannot release it', () => {
    setConfig({ pace: ['replies'] });
    const pace = trackPace();
    const prefix = `rv-upgrade-${++cursorRun}`;

    // Exhaust ordinary reply pacing so a TweetDetail request for post 500 is held for 'pace' only.
    deliver(xhrRequest('GET', detailUrl({ focalTweetId: '500' })), detailPage(`${prefix}-0`));
    for (let i = 0; i < defaultPacerOptions.limit; i++) {
      deliver(
        xhrRequest('GET', detailUrl({ focalTweetId: '500', cursor: `${prefix}-${i}` })),
        detailPage(`${prefix}-${i + 1}`),
      );
    }
    const beforeHold = counts().send;
    const heldThisPost = xhrRequest(
      'GET',
      detailUrl({ focalTweetId: '500', cursor: `${prefix}-${defaultPacerOptions.limit}` }),
    );
    // Also queue a TweetDetail request for a different post behind the active pace hold.
    deliver(xhrRequest('GET', detailUrl({ focalTweetId: '999' })), detailPage(`${prefix}-other`));
    const heldOtherPost = xhrRequest(
      'GET',
      detailUrl({ focalTweetId: '999', cursor: `${prefix}-other` }),
    );
    expect(counts().send).toBe(beforeHold + 1);
    expect(pace.held).toEqual(['replies']);

    // Turn the view on for post 500: the existing hold for post 500 gains 'reply-view', while
    // the hold for post 999 does not.
    send(events.replyView, true);

    // An unrelated config update releases 'pace': post 999 goes out, post 500 stays held.
    setConfig({ pace: ['replies'], markdown: true });
    expect(counts().send).toBe(beforeHold + 2);
    expect(xhrSend.mock.contexts[beforeHold + 1]).toBe(heldOtherPost);
    expect(pace.cleared()).toBe(0);

    // Turning the view off releases post 500 once.
    send(events.replyView, false);
    expect(counts().send).toBe(beforeHold + 3);
    expect(xhrSend.mock.contexts[beforeHold + 2]).toBe(heldThisPost);
    expect(pace.cleared()).toBe(1);
  });

  it('sends a held request once on feature restart (config, cleanup false, then true) and holds the next', () => {
    setConfig({ pace: ['replies'] });
    const pace = trackPace();
    const prefix = `rv-restart-${++cursorRun}`;

    deliver(xhrRequest('GET', detailUrl({ focalTweetId: '500' })), detailPage(`${prefix}-1`));
    send(events.replyView, true);
    const heldXhr = xhrRequest('GET', detailUrl({ focalTweetId: '500', cursor: `${prefix}-1` }));
    expect(counts().send).toBe(1);
    expect(pace.held).toEqual(['replies']);

    // Feature restarts on an option change: config updates, cleanup sends false, then view turns on again.
    setConfig({ pace: ['replies'] });
    expect(counts().send).toBe(1); // Config alone doesn't drop reply-view.
    send(events.replyView, false);
    expect(counts().send).toBe(2); // Cleanup releases the held request once.
    expect(xhrSend.mock.contexts[1]).toBe(heldXhr);
    expect(pace.cleared()).toBe(1);

    send(events.replyView, true);
    expect(counts().send).toBe(2); // Never re-sent.

    // The next automatic reply page is held at once.
    deliver(heldXhr, detailPage(`${prefix}-2`));
    xhrRequest('GET', detailUrl({ focalTweetId: '500', cursor: `${prefix}-2` }));
    expect(counts().send).toBe(2);
    expect(pace.held).toEqual(['replies', 'replies']);

    send(events.paceRelease);
    expect(counts().send).toBe(3);
  });

  it('releases ordinary pacing holds and resets a partly used pacing window when navigating to /quotes with the view off', () => {
    vi.useFakeTimers();
    try {
      setConfig({ pace: ['replies'] });
      const pace = trackPace();
      const prefix = `rv-quotes-off-${++cursorRun}`;

      // Part 1: exhaust ordinary reply pacing (view off), hold a request, then navigate to /quotes.
      deliver(xhrRequest('GET', detailUrl({ focalTweetId: '500' })), detailPage(`${prefix}-0`));
      for (let i = 0; i < defaultPacerOptions.limit; i++) {
        deliver(
          xhrRequest('GET', detailUrl({ focalTweetId: '500', cursor: `${prefix}-${i}` })),
          detailPage(`${prefix}-${i + 1}`),
        );
      }
      const beforeHold = counts().send;
      const heldXhr = xhrRequest(
        'GET',
        detailUrl({ focalTweetId: '500', cursor: `${prefix}-${defaultPacerOptions.limit}` }),
      );
      expect(counts().send).toBe(beforeHold);
      expect(pace.held).toEqual(['replies']);

      history.pushState(null, '', `${POST_PATH}/quotes`);
      expect(pace.cleared()).toBe(1);
      expect(counts().send).toBe(beforeHold);

      // Not aborted: sent once after navigation grace, pill stays cleared.
      vi.advanceTimersByTime(150);
      expect(counts().send).toBe(beforeHold + 1);
      expect(xhrSend.mock.contexts[beforeHold]).toBe(heldXhr);
      vi.advanceTimersByTime(500);
      expect(counts().send).toBe(beforeHold + 1);

      // Part 2: partly used pacing window resets across post -> /quotes (matches d31824f).
      history.pushState(null, '', POST_PATH);
      deliver(xhrRequest('GET', detailUrl({ focalTweetId: '500' })), detailPage(`${prefix}-w0`));
      for (let i = 0; i < defaultPacerOptions.limit - 1; i++) {
        deliver(
          xhrRequest('GET', detailUrl({ focalTweetId: '500', cursor: `${prefix}-w${i}` })),
          detailPage(`${prefix}-w${i + 1}`),
        );
      }
      const beforeQuotes = counts().send;

      history.pushState(null, '', `${POST_PATH}/quotes`);
      for (let i = 0; i < defaultPacerOptions.limit; i++) {
        deliver(
          xhrRequest(
            'GET',
            detailUrl({
              focalTweetId: '500',
              cursor: `${prefix}-w${defaultPacerOptions.limit - 1 + i}`,
            }),
          ),
          detailPage(`${prefix}-w${defaultPacerOptions.limit + i}`),
        );
      }
      expect(counts().send).toBe(beforeQuotes + defaultPacerOptions.limit);
      expect(pace.held).toEqual(['replies']);

      // The load after the fresh window is full holds as usual.
      xhrRequest(
        'GET',
        detailUrl({
          focalTweetId: '500',
          cursor: `${prefix}-w${defaultPacerOptions.limit * 2 - 1}`,
        }),
      );
      expect(pace.held).toEqual(['replies', 'replies']);
      send(events.paceRelease);
      expect(pace.cleared()).toBe(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it('treats navigating from a post to its /quotes as a departure when the view is on', () => {
    vi.useFakeTimers();
    try {
      setConfig({ pace: ['replies'] });
      const pace = trackPace();
      const prefix = `rv-quotes-on-${++cursorRun}`;

      // Case 1: un-aborted held request goes out once after grace, pill clears, flag goes false.
      deliver(xhrRequest('GET', detailUrl({ focalTweetId: '500' })), detailPage(`${prefix}-1`));
      send(events.replyView, true);
      const unAborted = xhrRequest(
        'GET',
        detailUrl({ focalTweetId: '500', cursor: `${prefix}-1` }),
      );
      expect(counts().send).toBe(1);
      expect(pace.held).toEqual(['replies']);

      history.pushState(null, '', `${POST_PATH}/quotes`);
      expect(pace.cleared()).toBe(1);
      expect(counts().send).toBe(1);

      vi.advanceTimersByTime(150);
      expect(counts().send).toBe(2);
      expect(xhrSend.mock.contexts[1]).toBe(unAborted);

      // Returning to the post has replyView === false until the feature turns it on again.
      history.pushState(null, '', POST_PATH);
      deliver(unAborted, detailPage(`${prefix}-2`));
      xhrRequest('GET', detailUrl({ focalTweetId: '500', cursor: `${prefix}-2` }));
      expect(counts().send).toBe(3);
      expect(pace.held).toEqual(['replies']);

      // Case 2: X aborts the held request during navigation grace -> never sent.
      send(events.replyView, true);
      const aborted = xhrRequest('GET', detailUrl({ focalTweetId: '500', cursor: `${prefix}-2` }));
      expect(counts().send).toBe(3);

      history.pushState(null, '', `${POST_PATH}/quotes`);
      expect(pace.cleared()).toBe(2);
      vi.advanceTimersByTime(20);
      aborted.abort();
      vi.advanceTimersByTime(500);
      expect(counts().send).toBe(3);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('Following sort-menu override (old client)', () => {
  it('skips rewriting enableRanking when the Popular override is set and rewrites again once cleared', () => {
    const orders: string[] = [];
    receive<string>(events.followingOrder, (order) => orders.push(order), scope.signal);
    setConfig({ followingRecent: true });

    // Without override: rewritten to false and reported as recent.
    xhrRequest('GET', graphqlUrl('HomeLatestTimeline', { count: 20, enableRanking: true }));
    expect(
      JSON.parse(new URL(String(xhrOpen.mock.calls[0]?.[1])).searchParams.get('variables') ?? '{}')
        .enableRanking,
    ).toBe(false);

    // Reader picks Popular in X's menu: GET and POST leave enableRanking: true untouched.
    send(events.followingOverride, true);
    expect(sessionStorage.getItem(FOLLOWING_POPULAR_KEY)).toBe('1');

    xhrRequest('GET', graphqlUrl('HomeLatestTimeline', { count: 20, enableRanking: true }));
    expect(
      JSON.parse(new URL(String(xhrOpen.mock.calls[1]?.[1])).searchParams.get('variables') ?? '{}')
        .enableRanking,
    ).toBe(true);

    const postBody = JSON.stringify({
      variables: { count: 20, enableRanking: true },
      queryId: 'qid',
    });
    xhrRequest('POST', graphqlUrl('HomeLatestTimeline'), postBody);
    expect(xhrSend.mock.calls[2]?.[0]).toBe(postBody);

    // Reader picks Recent again: override cleared and rewrite resumes immediately.
    send(events.followingOverride, false);
    expect(sessionStorage.getItem(FOLLOWING_POPULAR_KEY)).toBeNull();

    xhrRequest('POST', graphqlUrl('HomeLatestTimeline'), postBody);
    expect(JSON.parse(String(xhrSend.mock.calls[3]?.[0])).variables.enableRanking).toBe(false);
    expect(orders).toEqual(['recent', 'popular', 'popular', 'recent']);
    expect(counts()).toEqual({ open: 4, send: 4, fetch: 0 });
  });

  it('drops the remembered override when followingRecent turns off, so switching back to Recent starts clean', () => {
    setConfig({ followingRecent: true });
    send(events.followingOverride, true);
    expect(sessionStorage.getItem(FOLLOWING_POPULAR_KEY)).toBe('1');

    // Changing another option while followingRecent stays true keeps the override.
    setConfig({ followingRecent: true, pace: ['timeline'] });
    expect(sessionStorage.getItem(FOLLOWING_POPULAR_KEY)).toBe('1');
    xhrRequest('GET', graphqlUrl('HomeLatestTimeline', { count: 20, enableRanking: true }));
    expect(
      JSON.parse(new URL(String(xhrOpen.mock.calls[0]?.[1])).searchParams.get('variables') ?? '{}')
        .enableRanking,
    ).toBe(true);

    // Turning followingRecent off clears memory and sessionStorage.
    setConfig({ followingRecent: false });
    expect(sessionStorage.getItem(FOLLOWING_POPULAR_KEY)).toBeNull();

    // Switching followingRecent back on starts clean and rewrites again.
    setConfig({ followingRecent: true });
    xhrRequest('GET', graphqlUrl('HomeLatestTimeline', { count: 20, enableRanking: true }));
    expect(
      JSON.parse(new URL(String(xhrOpen.mock.calls[1]?.[1])).searchParams.get('variables') ?? '{}')
        .enableRanking,
    ).toBe(false);
  });

  it('ignores events.followingOverride(true) while followingRecent is off', () => {
    setConfig({ followingRecent: false });
    send(events.followingOverride, true);
    expect(sessionStorage.getItem(FOLLOWING_POPULAR_KEY)).toBeNull();

    setConfig({ followingRecent: true });
    xhrRequest('GET', graphqlUrl('HomeLatestTimeline', { count: 20, enableRanking: true }));
    expect(
      JSON.parse(new URL(String(xhrOpen.mock.calls[0]?.[1])).searchParams.get('variables') ?? '{}')
        .enableRanking,
    ).toBe(false);
  });

  it('answers followingOverride(true) with followingReloadNeeded only after a Following rewrite on this page load', async () => {
    const withFreshHooks = async (run: (openSpy: ReturnType<typeof vi.fn>) => void) => {
      const saved = {
        open: XMLHttpRequest.prototype.open,
        send: XMLHttpRequest.prototype.send,
        abort: XMLHttpRequest.prototype.abort,
        responseText: Object.getOwnPropertyDescriptor(XMLHttpRequest.prototype, 'responseText'),
        response: Object.getOwnPropertyDescriptor(XMLHttpRequest.prototype, 'response'),
        fetch: window.fetch,
        pushState: history.pushState,
        replaceState: history.replaceState,
        docAdd: document.addEventListener,
        winAdd: window.addEventListener,
      };
      const cleanupListeners: (() => void)[] = [];
      document.addEventListener = function (
        this: Document,
        type: string,
        listener: EventListenerOrEventListenerObject,
        options?: boolean | AddEventListenerOptions,
      ) {
        cleanupListeners.push(() => document.removeEventListener(type, listener, options));
        return saved.docAdd.call(this, type, listener, options);
      } as typeof document.addEventListener;
      window.addEventListener = function (
        this: Window,
        type: string,
        listener: EventListenerOrEventListenerObject,
        options?: boolean | AddEventListenerOptions,
      ) {
        cleanupListeners.push(() => window.removeEventListener(type, listener, options));
        return saved.winAdd.call(this, type, listener, options);
      } as typeof window.addEventListener;

      const freshOpen = vi.fn();
      const freshSend = vi.fn();
      const freshAbort = vi.fn();
      const prevCached = localStorage.getItem(PAGE_CONFIG_KEY);
      try {
        XMLHttpRequest.prototype.open =
          freshOpen as unknown as typeof XMLHttpRequest.prototype.open;
        XMLHttpRequest.prototype.send =
          freshSend as unknown as typeof XMLHttpRequest.prototype.send;
        XMLHttpRequest.prototype.abort =
          freshAbort as unknown as typeof XMLHttpRequest.prototype.abort;

        vi.resetModules();
        const { installHooks: installFresh } = await import('../src/page/hooks.ts');
        installFresh('old');
        run(freshOpen);
      } finally {
        document.addEventListener = saved.docAdd;
        window.addEventListener = saved.winAdd;
        for (const remove of cleanupListeners) remove();
        XMLHttpRequest.prototype.open = saved.open;
        XMLHttpRequest.prototype.send = saved.send;
        XMLHttpRequest.prototype.abort = saved.abort;
        if (saved.responseText) {
          Object.defineProperty(XMLHttpRequest.prototype, 'responseText', saved.responseText);
        }
        if (saved.response) {
          Object.defineProperty(XMLHttpRequest.prototype, 'response', saved.response);
        }
        window.fetch = saved.fetch;
        history.pushState = saved.pushState;
        history.replaceState = saved.replaceState;
        if (prevCached === null) localStorage.removeItem(PAGE_CONFIG_KEY);
        else localStorage.setItem(PAGE_CONFIG_KEY, prevCached);
        sessionStorage.clear();
      }
    };

    // 1. Nothing rewritten (X asked for enableRanking: false by itself) -> no reload needed.
    localStorage.setItem(
      PAGE_CONFIG_KEY,
      JSON.stringify({ ...defaultPageConfig, followingRecent: true }),
    );
    await withFreshHooks(() => {
      let reloads = 0;
      const sub = new AbortController();
      receive(events.followingReloadNeeded, () => reloads++, sub.signal);
      const xhr = new XMLHttpRequest();
      xhr.open('GET', graphqlUrl('HomeLatestTimeline', { count: 20, enableRanking: false }));
      xhr.send(null);
      send(events.followingOverride, true);
      expect(reloads).toBe(0);
      sub.abort();
    });

    // 2. Loaded with Popular pick already stored (nothing rewritten) -> no reload needed.
    localStorage.setItem(
      PAGE_CONFIG_KEY,
      JSON.stringify({ ...defaultPageConfig, followingRecent: true }),
    );
    sessionStorage.setItem(FOLLOWING_POPULAR_KEY, '1');
    await withFreshHooks(() => {
      let reloads = 0;
      const sub = new AbortController();
      receive(events.followingReloadNeeded, () => reloads++, sub.signal);
      const xhr = new XMLHttpRequest();
      xhr.open('GET', graphqlUrl('HomeLatestTimeline', { count: 20, enableRanking: true }));
      xhr.send(null);
      send(events.followingOverride, true);
      expect(reloads).toBe(0);
      sub.abort();
    });

    // 3. Ranked request rewritten to Recent -> reload needed on Popular pick, and still needed on
    // a later Popular pick after picking Recent on the same page load.
    localStorage.setItem(
      PAGE_CONFIG_KEY,
      JSON.stringify({ ...defaultPageConfig, followingRecent: true }),
    );
    await withFreshHooks((freshOpen) => {
      let reloads = 0;
      const sub = new AbortController();
      receive(events.followingReloadNeeded, () => reloads++, sub.signal);
      const xhr = new XMLHttpRequest();
      xhr.open('GET', graphqlUrl('HomeLatestTimeline', { count: 20, enableRanking: true }));
      xhr.send(null);
      expect(
        JSON.parse(
          new URL(String(freshOpen.mock.calls[0]?.[1])).searchParams.get('variables') ?? '{}',
        ).enableRanking,
      ).toBe(false);

      send(events.followingOverride, true);
      expect(reloads).toBe(1);

      send(events.followingOverride, false);
      send(events.followingOverride, true);
      expect(reloads).toBe(2);
      sub.abort();
    });

    // 4. Fresh page load (new installHooks) starts with the flag unset again.
    localStorage.setItem(
      PAGE_CONFIG_KEY,
      JSON.stringify({ ...defaultPageConfig, followingRecent: true }),
    );
    await withFreshHooks(() => {
      let reloads = 0;
      const sub = new AbortController();
      receive(events.followingReloadNeeded, () => reloads++, sub.signal);
      send(events.followingOverride, true);
      expect(reloads).toBe(0);
      sub.abort();
    });
  });

  it('keeps the Popular override across a cached startup config with followingRecent: false and clears only on loaded settings', () => {
    setConfig({ followingRecent: true });
    send(events.followingOverride, true);
    expect(sessionStorage.getItem(FOLLOWING_POPULAR_KEY)).toBe('1');

    // Startup cached config (e.g. cold localStorage cache) arrives with followingRecent: false.
    send(events.config, { ...defaultPageConfig, followingRecent: false, cached: true });
    expect(sessionStorage.getItem(FOLLOWING_POPULAR_KEY)).toBe('1');

    // Loaded settings arrive with followingRecent: true -> override still active.
    send(events.config, { ...defaultPageConfig, followingRecent: true });
    xhrRequest('GET', graphqlUrl('HomeLatestTimeline', { count: 20, enableRanking: true }));
    expect(
      JSON.parse(new URL(String(xhrOpen.mock.calls[0]?.[1])).searchParams.get('variables') ?? '{}')
        .enableRanking,
    ).toBe(true);

    // Startup cached config again, followed by loaded settings with followingRecent: false -> cleared.
    send(events.config, { ...defaultPageConfig, followingRecent: false, cached: true });
    expect(sessionStorage.getItem(FOLLOWING_POPULAR_KEY)).toBe('1');
    send(events.config, { ...defaultPageConfig, followingRecent: false });
    expect(sessionStorage.getItem(FOLLOWING_POPULAR_KEY)).toBeNull();

    send(events.config, { ...defaultPageConfig, followingRecent: true });
    xhrRequest('GET', graphqlUrl('HomeLatestTimeline', { count: 20, enableRanking: true }));
    expect(
      JSON.parse(new URL(String(xhrOpen.mock.calls[1]?.[1])).searchParams.get('variables') ?? '{}')
        .enableRanking,
    ).toBe(false);
  });

  it('survives a reload of the page script via sessionStorage on the old client', async () => {
    const saved = {
      open: XMLHttpRequest.prototype.open,
      send: XMLHttpRequest.prototype.send,
      abort: XMLHttpRequest.prototype.abort,
      responseText: Object.getOwnPropertyDescriptor(XMLHttpRequest.prototype, 'responseText'),
      response: Object.getOwnPropertyDescriptor(XMLHttpRequest.prototype, 'response'),
      fetch: window.fetch,
      pushState: history.pushState,
      replaceState: history.replaceState,
      docAdd: document.addEventListener,
      winAdd: window.addEventListener,
    };
    const cleanupListeners: (() => void)[] = [];
    document.addEventListener = function (
      this: Document,
      type: string,
      listener: EventListenerOrEventListenerObject,
      options?: boolean | AddEventListenerOptions,
    ) {
      cleanupListeners.push(() => document.removeEventListener(type, listener, options));
      return saved.docAdd.call(this, type, listener, options);
    } as typeof document.addEventListener;
    window.addEventListener = function (
      this: Window,
      type: string,
      listener: EventListenerOrEventListenerObject,
      options?: boolean | AddEventListenerOptions,
    ) {
      cleanupListeners.push(() => window.removeEventListener(type, listener, options));
      return saved.winAdd.call(this, type, listener, options);
    } as typeof window.addEventListener;

    const freshOpen = vi.fn();
    const freshSend = vi.fn();
    const freshAbort = vi.fn();
    const prevCached = localStorage.getItem(PAGE_CONFIG_KEY);
    try {
      XMLHttpRequest.prototype.open = freshOpen as unknown as typeof XMLHttpRequest.prototype.open;
      XMLHttpRequest.prototype.send = freshSend as unknown as typeof XMLHttpRequest.prototype.send;
      XMLHttpRequest.prototype.abort =
        freshAbort as unknown as typeof XMLHttpRequest.prototype.abort;

      localStorage.setItem(
        PAGE_CONFIG_KEY,
        JSON.stringify({ ...defaultPageConfig, followingRecent: true }),
      );
      sessionStorage.setItem(FOLLOWING_POPULAR_KEY, '1');

      vi.resetModules();
      const { installHooks: installFresh } = await import('../src/page/hooks.ts');
      installFresh('old');

      // First request after reload, before events.config even arrives: not rewritten.
      const xhr = new XMLHttpRequest();
      xhr.open('GET', graphqlUrl('HomeLatestTimeline', { count: 20, enableRanking: true }));
      xhr.send(null);
      expect(
        JSON.parse(
          new URL(String(freshOpen.mock.calls[0]?.[1])).searchParams.get('variables') ?? '{}',
        ).enableRanking,
      ).toBe(true);

      // Routine events.config with followingRecent: true keeps the override intact.
      send(events.config, { ...defaultPageConfig, followingRecent: true });
      const xhr2 = new XMLHttpRequest();
      xhr2.open('GET', graphqlUrl('HomeLatestTimeline', { count: 20, enableRanking: true }));
      xhr2.send(null);
      expect(
        JSON.parse(
          new URL(String(freshOpen.mock.calls[1]?.[1])).searchParams.get('variables') ?? '{}',
        ).enableRanking,
      ).toBe(true);

      // Setting changed to Popular drops the override; switching back to Recent rewrites again.
      send(events.config, { ...defaultPageConfig, followingRecent: false });
      expect(sessionStorage.getItem(FOLLOWING_POPULAR_KEY)).toBeNull();
      send(events.config, { ...defaultPageConfig, followingRecent: true });
      const xhr3 = new XMLHttpRequest();
      xhr3.open('GET', graphqlUrl('HomeLatestTimeline', { count: 20, enableRanking: true }));
      xhr3.send(null);
      expect(
        JSON.parse(
          new URL(String(freshOpen.mock.calls[2]?.[1])).searchParams.get('variables') ?? '{}',
        ).enableRanking,
      ).toBe(false);
    } finally {
      document.addEventListener = saved.docAdd;
      window.addEventListener = saved.winAdd;
      for (const remove of cleanupListeners) remove();
      XMLHttpRequest.prototype.open = saved.open;
      XMLHttpRequest.prototype.send = saved.send;
      XMLHttpRequest.prototype.abort = saved.abort;
      if (saved.responseText) {
        Object.defineProperty(XMLHttpRequest.prototype, 'responseText', saved.responseText);
      }
      if (saved.response) {
        Object.defineProperty(XMLHttpRequest.prototype, 'response', saved.response);
      }
      window.fetch = saved.fetch;
      history.pushState = saved.pushState;
      history.replaceState = saved.replaceState;
      if (prevCached === null) localStorage.removeItem(PAGE_CONFIG_KEY);
      else localStorage.setItem(PAGE_CONFIG_KEY, prevCached);
      sessionStorage.clear();
    }
  });
});
