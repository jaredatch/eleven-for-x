// A file of its own, for a page where nothing was folded before Reposts started: its click
// handler then hears a click before folding's does (core/collapse.ts listens from the first fold).
import { expect, it, vi } from 'vitest';
import { h, watch } from '../src/core/dom.ts';
import { addTweets, type TweetMeta } from '../src/core/tweets.ts';
import reposts from '../src/features/reposts/index.ts';
import { setXPage } from '../src/x/page.ts';
import { post, row, timeline } from './helpers/x-new.ts';

it('opens a collapsed repost on a click on its line, not the menu of the link behind it', () => {
  vi.stubGlobal('matchMedia', () => ({ matches: false })); // A menu would ask it for its colors.
  setXPage('new');
  const facts: Omit<TweetMeta, 'id' | 'handle'> = { authorId: '1', text: '' };
  addTweets([
    { ...facts, id: '10', handle: 'someone' },
    { ...facts, id: '11', handle: 'Ann', authorId: '2', repostOf: '10' },
  ]);
  const el = post('10', { repostedBy: 'Ann' });
  const tab = { role: 'tab', 'data-pinned-timeline': 'for-you', 'aria-selected': 'true' };
  document.body.append(h('button', tab), timeline(row(el)));
  const { signal } = new AbortController();
  reposts.run?.({
    options: { reposts: 'collapse', quotes: 'show' },
    signal,
    watch: (selector, callback) => watch(selector, callback, signal),
    onRoute: (callback) => callback({ name: 'home', path: '/home' }),
    onData: () => {},
  });
  expect(el.dataset.elevenCollapsed).toBe('reposts');
  el.click();
  expect(el.dataset.elevenOpen).toBe('');
  expect(document.getElementById('eleven-menu-host')).toBeNull();
});
