import { afterEach, describe, expect, it } from 'vitest';
import { h, watch } from '../src/core/dom.ts';
import suggestions from '../src/features/suggestions/index.ts';

const cell = (...children: HTMLElement[]) =>
  h('div', { 'data-testid': 'cellInnerDiv' }, ...children);
const post = () => cell(h('article', { 'data-testid': 'tweet' }));
const heading = () => cell(h('h2', {}, 'Heading'));
const item = (testid = 'UserCell') => cell(h('div', { 'data-testid': testid }));
const tags = (...cells: HTMLElement[]) => cells.map((el) => el.dataset.elevenSuggestion);

/** A timeline of X's, on the page. */
function mount(...cells: HTMLElement[]) {
  const timeline = h('div', {}, ...cells);
  document.body.append(timeline);
  return timeline;
}

const go = (path: string) => history.replaceState(null, '', path);

/** MutationObserver callbacks run as microtasks. */
const settle = () => new Promise<void>((resolve) => setTimeout(resolve));

function start() {
  const controller = new AbortController();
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
    onRoute: () => {},
    onData: () => {},
  });
  return () => {
    controller.abort();
    cleanup?.();
  };
}

let stop: (() => void) | undefined;
afterEach(() => {
  stop?.();
  stop = undefined;
  document.body.replaceChildren();
  go('/');
});

describe('suggestions', () => {
  it('tags a module among posts: its heading and the rows after it, up to the next post', () => {
    go('/home');
    const cells = [post(), heading(), item(), item(), post()];
    mount(...cells);
    stop = start();
    expect(tags(...cells)).toEqual([undefined, 'module', 'module', 'module', undefined]);
  });

  it('tags everything from the heading down on a post\u2019s page, posts included', () => {
    go('/jack/status/20');
    const cells = [post(), post(), heading(), post(), post()];
    mount(...cells);
    stop = start();
    expect(tags(...cells)).toEqual([undefined, undefined, 'discover', 'discover', 'discover']);
  });

  it.each([
    '/jack/lists',
    '/jack/lists/memberships',
    '/i/lists/suggested',
    '/i/lists/123/members',
    '/jack/followers',
    '/i/connect_people',
    '/search',
    '/jack/status/20/retweets',
  ])('leaves %s as X drew it', (path) => {
    go(path);
    const cells = [heading(), item('listCell'), heading(), item('listCell')];
    mount(...cells);
    stop = start();
    expect(tags(...cells)).toEqual([undefined, undefined, undefined, undefined]);
  });

  it('keeps reading a timeline the same way while a photo or the post box is open over it', async () => {
    go('/home');
    const cells = [post(), heading(), item(), post()];
    const timeline = mount(...cells);
    stop = start();

    for (const overlay of ['/jack/status/20/photo/1', '/compose/post']) {
      go(overlay);
      const late = [heading(), item(), post()];
      timeline.append(...late);
      await settle();
      expect(tags(...cells)).toEqual([undefined, 'module', 'module', undefined]);
      expect(tags(...late)).toEqual(['module', 'module', undefined]);
    }
  });

  it('reads the conversation beside an open photo as a post\u2019s page, and not the timeline under it', async () => {
    go('/home');
    const under = [heading(), item(), post()];
    mount(...under);
    stop = start();

    go('/jack/status/20/photo/1');
    const beside = [post(), heading(), post()];
    mount(...beside);
    await settle();
    expect(tags(...beside)).toEqual([undefined, 'discover', 'discover']);
    expect(tags(...under)).toEqual(['module', 'module', undefined]);
  });

  it('reads a new page\u2019s timeline for what that page is', async () => {
    go('/jack');
    const profile = [post(), heading(), item()];
    mount(...profile);
    stop = start();
    expect(tags(...profile)).toEqual([undefined, 'module', 'module']);

    go('/jack/lists');
    const lists = [heading(), item('listCell')];
    mount(...lists);
    await settle();
    expect(tags(...lists)).toEqual([undefined, undefined]);
  });

  it('keeps tags below a heading that has left the page', async () => {
    go('/jack/status/20');
    const head = heading();
    const below = [post(), post()];
    mount(post(), head, ...below);
    stop = start();

    head.remove();
    go('/jack/status/20/photo/1');
    go('/jack/status/20');
    await settle();
    expect(tags(...below)).toEqual(['discover', 'discover']);
  });

  it('takes its tags off when it stops', () => {
    go('/home');
    const head = heading();
    mount(head);
    start()();
    expect(tags(head)).toEqual([undefined]);
  });
});
