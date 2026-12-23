// Black-box tests for the MAIN-world request hooks: Eleven only observes X's traffic, adjusts
// specific variables on requests X is already making, paces next-page loads without dropping or
// duplicating them, and never originates a request of its own.

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  defaultPageConfig,
  events,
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
const fetchSpy = vi.fn<(input: RequestInfo | URL, init?: RequestInit) => Promise<Response>>();

const xhrProps = ['responseText', 'response', 'status', 'readyState'] as const;
const originals = {
  open: XMLHttpRequest.prototype.open,
  send: XMLHttpRequest.prototype.send,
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
    response: (xhr) => responses.get(xhr) ?? '',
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
  window.fetch = fetchSpy as unknown as typeof window.fetch;

  localStorage.setItem(PAGE_CONFIG_KEY, JSON.stringify(defaultPageConfig));
  installHooks('old');
  callsAtInstall = counts();
});

beforeEach(() => {
  scope = new AbortController();
  setConfig({});
  xhrOpen.mockClear();
  xhrSend.mockClear();
  fetchSpy.mockReset();
  fetchSpy.mockImplementation(async () => new Response('{}', { status: 200 }));
});

afterEach(() => scope.abort());

afterAll(() => {
  setConfig({});
  XMLHttpRequest.prototype.open = originals.open;
  XMLHttpRequest.prototype.send = originals.send;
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

  it('does not half-apply old-client rewrites to new-client fetch requests', async () => {
    setConfig({ followingRecent: true, repliesRanking: 'Recency' });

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
});
