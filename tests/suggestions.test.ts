import { afterEach, describe, expect, it } from 'vitest';
import { h, watch } from '../src/core/dom.ts';
import { parseRoute, type Route } from '../src/core/route.ts';
import suggestions, { classify, suggestionMode } from '../src/features/suggestions/index.ts';

const cell = (...children: HTMLElement[]) =>
  h('div', { 'data-testid': 'cellInnerDiv' }, ...children);
const post = () => cell(h('article', { 'data-testid': 'tweet' }));
const heading = (text: string) => cell(h('h2', {}, text));
const item = (testid = 'listCell') => cell(h('div', { 'data-testid': testid }));

function mount(...cells: HTMLElement[]) {
  const list = h('div', {}, ...cells);
  document.body.append(list);
  return list;
}

function start(initialPath: string) {
  const controller = new AbortController();
  let routeListener: ((route: Route) => void) | undefined;
  const cleanup = suggestions.run?.({
    options: {
      timeline: true,
      discover: true,
      whoToFollow: true,
      trends: false,
      news: false,
      live: true,
    },
    signal: controller.signal,
    watch: (selector, callback) => watch(selector, callback, controller.signal),
    onRoute: (callback) => {
      routeListener = callback;
      callback(parseRoute(initialPath));
    },
    onData: () => {},
  });
  return {
    navigate: (path: string) => routeListener?.(parseRoute(path)),
    stop: () => {
      controller.abort();
      cleanup?.();
    },
  };
}

afterEach(() => {
  document.body.replaceChildren();
});

describe('suggestionMode', () => {
  it.each([
    ['/home', 'module'],
    ['/jack', 'module'],
    ['/jack/with_replies', 'module'],
    ['/i/lists/123', 'module'],
    ['/jack/status/20', 'discover'],
    ['/jack/status/20/photo/1', 'discover'],
    ['/jack/lists', undefined],
    ['/jack/lists/memberships', undefined],
    ['/i/lists/suggested', undefined],
    ['/i/lists/123/members', undefined],
    ['/jack/followers', undefined],
    ['/i/connect_people', undefined],
    ['/i/bookmarks', undefined],
    ['/explore', undefined],
    ['/search', undefined],
    ['/jack/status/20/retweets', undefined],
  ])('%s → %s', (path, expected) => {
    expect(suggestionMode(parseRoute(path))).toBe(expected);
  });
});

describe('classify', () => {
  it('tags heading and following non-post cells in module mode, stopping at the next post', () => {
    const firstPost = post();
    const head = heading('Who to follow');
    const row = item('UserCell');
    const nextPost = post();
    mount(firstPost, head, row, nextPost);

    expect(classify(firstPost, 'module')).toBeUndefined();
    expect(classify(head, 'module')).toBe('module');
    expect(classify(row, 'module')).toBe('module');
    expect(classify(nextPost, 'module')).toBeUndefined();
    expect(head.dataset.elevenSuggestion).toBe('module');
    expect(row.dataset.elevenSuggestion).toBe('module');
    expect(nextPost.dataset.elevenSuggestion).toBeUndefined();
  });

  it('tags heading and everything below it (posts included) in discover mode', () => {
    const reply = post();
    const head = heading('Discover more');
    const rec = post();
    mount(reply, head, rec);

    expect(classify(reply, 'discover')).toBeUndefined();
    expect(classify(head, 'discover')).toBe('discover');
    expect(classify(rec, 'discover')).toBe('discover');
  });

  it('clears any existing tag when mode is undefined', () => {
    const head = heading('Your Lists');
    head.dataset.elevenSuggestion = 'module';
    mount(head);

    expect(classify(head, undefined)).toBeUndefined();
    expect(head.dataset.elevenSuggestion).toBeUndefined();
  });
});

describe('suggestions feature', () => {
  it('leaves the Lists page untouched', () => {
    const discover = heading('Discover new Lists');
    const suggested = item('listCell');
    const yours = heading('Your Lists');
    const owned = item('listCell');
    mount(discover, suggested, yours, owned);

    const run = start('/jack/lists');
    expect([discover, suggested, yours, owned].map((el) => el.dataset.elevenSuggestion)).toEqual([
      undefined,
      undefined,
      undefined,
      undefined,
    ]);
    run.stop();
  });

  it('clears stale tags when navigating from a timeline to a non-timeline page', () => {
    const head = heading('Who to follow');
    const row = item('UserCell');
    mount(head, row);

    const run = start('/home');
    expect(head.dataset.elevenSuggestion).toBe('module');
    expect(row.dataset.elevenSuggestion).toBe('module');

    run.navigate('/jack/lists');
    expect(head.dataset.elevenSuggestion).toBeUndefined();
    expect(row.dataset.elevenSuggestion).toBeUndefined();
    run.stop();
  });

  it('classifies existing cells when navigating from Lists to Home', () => {
    const head = heading('Who to follow');
    const row = item('UserCell');
    const tweet = post();
    mount(head, row, tweet);

    const run = start('/jack/lists');
    expect(head.dataset.elevenSuggestion).toBeUndefined();

    run.navigate('/home');
    expect(head.dataset.elevenSuggestion).toBe('module');
    expect(row.dataset.elevenSuggestion).toBe('module');
    expect(tweet.dataset.elevenSuggestion).toBeUndefined();
    run.stop();
  });

  it('reclassifies when navigating between a post page and Home', () => {
    const head = heading('Heading');
    const tweet = post();
    mount(head, tweet);

    const run = start('/jack/status/20');
    expect(head.dataset.elevenSuggestion).toBe('discover');
    expect(tweet.dataset.elevenSuggestion).toBe('discover');

    run.navigate('/home');
    expect(head.dataset.elevenSuggestion).toBe('module');
    expect(tweet.dataset.elevenSuggestion).toBeUndefined();
    run.stop();
  });

  it('clears tags when the feature stops', () => {
    const head = heading('Who to follow');
    mount(head);

    const run = start('/home');
    expect(head.dataset.elevenSuggestion).toBe('module');

    run.stop();
    expect(head.dataset.elevenSuggestion).toBeUndefined();
  });
});
