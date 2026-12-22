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
