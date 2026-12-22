// Folding on both of X's clients: what tests/collapse.test.ts pins for the old one in cells, and
// what is only true of the new one, where a row can hold several posts and measures itself.
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  filtered,
  release,
  releaseAll,
  restore,
  type Treatment,
  treat,
} from '../src/core/collapse.ts';
import { h, watch } from '../src/core/dom.ts';
import { addTweets, type TweetMeta } from '../src/core/tweets.ts';
import type { XClient } from '../src/x/client.ts';
import { setXPage, xPage } from '../src/x/page.ts';
import {
  focusedPost,
  leftMenu,
  post as newPost,
  quote,
  row,
  showMore,
  timeline,
} from './helpers/x-new.ts';

/** Tweet ids are remembered across tests, so each test gets its own. */
let base = 500_000;
const id = (i: number) => `${base + i}`;
/** Past the observers, the features' and the grouping microtasks. */
const settled = () => new Promise((resolve) => setTimeout(resolve));

const meta = (i: number, more: Partial<TweetMeta> = {}): TweetMeta => ({
  id: id(i),
  authorId: `author-${i}`,
  handle: `user${i}`,
  blueVerified: false,
  orgVerified: false,
  following: false,
  followedBy: false,
  text: '',
  ...more,
});

/** Each post answers the one before it. */
const chain = (...more: (Partial<TweetMeta> | undefined)[]) =>
  addTweets(more.map((extra, i) => meta(i, { replyToId: i ? id(i - 1) : undefined, ...extra })));

const fold = (el: Element | undefined, i: number, treatment: Treatment = 'collapse') =>
  treat(el as HTMLElement, 'test', treatment, `@user${i} · show`, id(i));

const foldAll = (els: HTMLElement[]) => {
  for (const [i, el] of els.entries()) fold(el, i);
};

/** `N` elements, so that taking them apart gives elements. */
type Posts<N extends number, T extends HTMLElement[] = []> = T['length'] extends N
  ? T
  : Posts<N, [...T, HTMLElement]>;

const make = <N extends number>(
  n: N,
  options: Record<number, Parameters<typeof newPost>[1]> = {},
) =>
  Array.from({ length: n }, (_, i) =>
    newPost(id(i), { handle: `user${i}`, ...options[i] }),
  ) as HTMLElement[] as Posts<N>;

/** What shows of each post: its line, 'open', 'hidden' or nothing for a post left alone. */
const state = (els: HTMLElement[]) =>
  els.map(({ dataset: d }) => {
    if (d.elevenHidden !== undefined) return d.elevenHidden === 'answers' ? 'answer' : 'hidden';
    if (d.elevenCollapsed === undefined) return '';
    if (d.elevenOpen !== undefined) return 'open';
    if (d.elevenGrouped !== undefined) return '-';
    return d.elevenGroup ? `group of ${Number.parseInt(d.elevenGroup, 10)}` : 'line';
  });

beforeEach(() => {
  base += 1000;
  releaseAll('test');
  document.documentElement.dataset.elevenRoute = 'status';
  history.replaceState(null, '', `/author/status/${id(999)}`);
});

afterEach(() => {
  setXPage('old');
  document.body.replaceChildren();
});

const oldCell = (i: number) =>
  h(
    'div',
    { 'data-testid': 'cellInnerDiv' },
    h(
      'div',
      {},
      h(
        'article',
        { 'data-testid': 'tweet' },
        h('a', { href: `/user${i}/status/${id(i)}` }, h('time')),
      ),
    ),
  );

describe.each<XClient>(['old', 'new'])('on the %s client', (client) => {
  beforeEach(() => setXPage(client));

  /** One post per row; returns the post elements. */
  const mount = <N extends number>(n: N) => {
    const indexes = Array.from({ length: n }, (_, i) => i);
    if (client === 'old') document.body.append(h('div', {}, ...indexes.map(oldCell)));
    else {
      const posts = indexes.map((i) => newPost(id(i), { handle: `user${i}` }));
      document.body.append(timeline(...posts.map((el) => row(el))));
    }
    return [...document.querySelectorAll<HTMLElement>(xPage().post)] as Posts<N>;
  };

  it('groups runs of three or more, and stops at a post left alone', async () => {
    const posts = mount(7);
    for (const i of [0, 1, 2, 3, 5, 6]) fold(posts[i], i);
    await settled();
    expect(state(posts)).toEqual(['group of 4', '-', '-', '-', '', 'line', 'line']);
  });

  it('opens a group into lines, and a line into its post', async () => {
    const posts = mount(3);
    foldAll(posts);
    await settled();
    posts[0]?.click();
    await settled();
    expect(state(posts)).toEqual(['line', 'line', 'line']);
    posts[1]?.click();
    await settled();
    expect(state(posts)).toEqual(['line', 'open', 'line']);
  });

  it('hands the line on when the run’s first row leaves', async () => {
    const posts = mount(5);
    foldAll(posts);
    await settled();
    xPage().row(posts[0])?.remove();
    await settled();
    expect(state(posts.slice(1))).toEqual(['group of 4', '-', '-', '-']);
  });

  it('hides what answers a folded reply, and brings it back with it', async () => {
    chain({}, {}, {});
    const posts = mount(3);
    fold(posts[0], 0);
    await settled();
    expect(state(posts)).toEqual(['line', 'answer', 'answer']);
    posts[0]?.click();
    await settled();
    expect(state(posts)).toEqual(['open', '', '']);
  });

  it('remembers what the reader opened when X mounts a post anew', async () => {
    const posts = mount(4);
    foldAll(posts);
    await settled();
    posts[0]?.click(); // The group,
    posts[2]?.click(); // then one of its lines.
    restore(id(3));

    document.body.replaceChildren();
    const again = mount(4);
    foldAll(again);
    await settled();
    expect(state(again)).toEqual(['line', 'line', 'open', '']);
  });

  it('hides a post as context for another until that one is shown', async () => {
    const posts = mount(2);
    fold(posts[1], 1);
    treat(posts[0], 'test', 'hide', '', id(0), id(1));
    expect(state(posts)).toEqual(['hidden', 'line']);
    expect(filtered().map((entry) => entry.id)).toEqual([id(1)]);
    posts[1]?.click();
    expect(state(posts)).toEqual(['', 'open']);
  });

  it('leaves an ad alone when X’s data says it is one', async () => {
    chain({}, { promoted: true }, {}, {}, {}, {});
    const posts = mount(6);
    fold(posts[0], 0);
    expect(fold(posts[1], 1)).toBe(false);
    expect(fold(posts[1], 1, 'hide')).toBe(false);
    for (const i of [2, 3, 4]) fold(posts[i], i);
    await settled();
    // Not an answer to the first, not in the run around it, and not listed.
    expect(state(posts)).toEqual(['line', '', 'group of 3', '-', '-', 'answer']);
    expect(filtered().map((entry) => entry.id)).not.toContain(id(1));
  });

  it('lets go of a post that turns out to be an ad', async () => {
    addTweets([meta(0)]);
    const [first] = mount(1);
    expect(fold(first, 0)).toBe(true);
    addTweets([meta(0, { promoted: true })]);
    expect(fold(first, 0)).toBe(false);
    expect(state([first])).toEqual(['']);
  });
});

describe('rows of the new client', () => {
  beforeEach(() => setXPage('new'));

  it('counts a run across rows and inside one', async () => {
    const posts = make(5);
    const [a, b, c, d, e] = posts;
    document.body.append(timeline(row(a, b), row(c), row(d, e)));
    foldAll(posts);
    await settled();
    expect(state(posts)).toEqual(['group of 5', '-', '-', '-', '-']);
  });

  it('ends a run at an ad, the focused post and “show more”, in a row of their own or not', async () => {
    const posts = make(13, { 3: { ad: true } });
    const p = posts;
    document.body.append(
      timeline(
        row(p[0], p[1]),
        row(p[2], p[3]), // The ad, which only the page tells.
        row(p[4], p[5]),
        row(focusedPost(quote('901'))),
        row(p[6], p[7]),
        row(showMore()),
        row(p[8], p[9], showMore(), p[10]),
        row(p[11], p[12]),
      ),
    );
    foldAll(posts);
    await settled();
    expect(state(posts)).toEqual([
      ...['group of 3', '-', '-', ''],
      ...['line', 'line', 'line', 'line', 'line', 'line'],
      ...['group of 3', '-', '-'],
    ]);
  });

  it('counts each timeline on its own', async () => {
    const posts = make(5);
    const [a, b, c, d, e] = posts;
    document.body.append(timeline(row(a), row(b)), timeline(row(c), row(d), row(e)));
    foldAll(posts);
    await settled();
    expect(state(posts)).toEqual(['line', 'line', 'group of 3', '-', '-']);
  });

  it('follows a chain of answers through rows, up to an ad or the reader’s own reply', async () => {
    chain({}, {}, {}, {}, { handle: 'Me' }, {});
    const posts = make(6);
    const [a, b, c, d, e, f] = posts;
    document.body.append(leftMenu('Me'), timeline(row(a, b), row(c), row(d, e, f)));
    fold(posts[0], 0);
    await settled();
    expect(state(posts)).toEqual(['line', 'answer', 'answer', 'answer', '', '']);

    document.body.replaceChildren();
    const withAd = make(4, { 2: { ad: true } });
    document.body.append(timeline(...withAd.map((el) => row(el))));
    fold(withAd[0], 0);
    await settled();
    expect(state(withAd)).toEqual(['line', 'answer', '', '']);
  });

  it('works out runs and chains again when a row leaves with its posts', async () => {
    chain({}, {}, {}, {}, {});
    const posts = make(5);
    const [a, b, c, d, e] = posts;
    const first = row(a, b);
    document.body.append(timeline(first, row(c), row(d), row(e)));
    foldAll(posts);
    await settled();
    first.remove();
    await settled();
    expect(state(posts.slice(2))).toEqual(['group of 3', '-', '-']);

    // The folded post an answer belongs to, hidden so that it never drew a line.
    document.body.replaceChildren();
    const [root, answer] = make(2);
    const rootRow = row(root);
    document.body.append(timeline(rootRow, row(answer)));
    fold(root, 0, 'hide');
    await settled();
    expect(state([root, answer])).toEqual(['hidden', 'answer']);
    rootRow.remove();
    await settled();
    expect(state([answer])).toEqual(['']);
  });

  it('treats and groups rows X mounts anew before anything but microtasks runs', async () => {
    const list = timeline();
    document.body.append(list);
    const controller = new AbortController();
    watch(
      xPage().post,
      (el) => {
        treat(el, 'test', 'collapse', 'x · show', xPage().idOf(el) ?? '');
      },
      controller.signal,
    );
    for (let round = 0; round < 2; round++) {
      const posts = make(3);
      list.replaceChildren(...posts.map((el) => row(el)));
      // Where X's own code would measure a row while adding it: too early for anyone else.
      expect(state(posts)).toEqual(['', '', '']);
      // Every microtask queued so far, and the ones those queue, run before this message; a
      // browser lays out and calls ResizeObservers later still.
      await new Promise<void>((resolve) => {
        const { port1, port2 } = new MessageChannel();
        port1.onmessage = () => {
          port1.close();
          resolve();
        };
        port2.postMessage(null);
      });
      expect(state(posts)).toEqual(['group of 3', '-', '-']);
    }
    controller.abort();
  });

  it('opens on a click anywhere in the line, before X hears of it', async () => {
    const [el] = make(1);
    document.body.append(timeline(row(el)));
    let heard = 0;
    el.addEventListener('click', () => heard++);
    fold(el, 0);
    el.click(); // The line is the post's own ::after: a click on it has the post as target.
    expect(state([el])).toEqual(['open']);
    expect(heard).toBe(0);
    el.click();
    expect(heard).toBe(1);
  });
});

describe('the styles of folding', () => {
  const css = readFileSync('src/core/core.css', 'utf8');
  let style: HTMLStyleElement;
  beforeEach(() => {
    setXPage('new');
    document.documentElement.classList.add('eleven');
    style = h('style', {}, css);
    document.head.append(style);
  });
  afterEach(() => {
    style.remove();
    document.documentElement.classList.remove('eleven');
  });

  const shown = (el: Element) => getComputedStyle(el).display !== 'none';
  /** Whether a row is kept at the pixel X needs to see it as empty. */
  const floor = (el: Element) => getComputedStyle(xPage().row(el) as Element).minHeight;

  it('takes a hidden post away whole, and keeps its row measurable', async () => {
    chain({}, {});
    const [a, b, c, d] = make(4);
    document.body.append(timeline(row(a), row(b), row(c, d)));
    fold(a, 0, 'hide'); // b answers it.
    fold(c, 2, 'hide');
    await settled();
    expect([a, b, c, d].map(shown)).toEqual([false, false, false, true]);
    expect([a, b].map(floor)).toEqual(['1px', '1px']);

    fold(d, 3, 'hide');
    expect(shown(d)).toBe(false);
    expect(floor(d)).toBe('1px');

    release(a, 'test');
    await settled();
    expect([a, b].map(shown)).toEqual([true, true]);
    expect([a, b].map(floor)).not.toContain('1px');
  });

  it('draws one line for a group, in the place of its first post', async () => {
    const posts = make(4);
    const [a, b, c, d] = posts;
    document.body.append(timeline(row(a, b), row(c, d)));
    foldAll(posts);
    await settled();
    expect(posts.map(shown)).toEqual([true, false, false, false]);
    expect(floor(c)).toBe('1px');
    // The post stays, without its room, its border or anything in it.
    const { padding, borderBottomWidth } = getComputedStyle(a);
    expect([padding, borderBottomWidth]).toEqual(['0px', '0px']);
    expect([...a.children].some(shown)).toBe(false);

    a.click();
    await settled();
    expect(posts.map(shown)).toEqual([true, true, true, true]);
    expect(floor(c)).not.toBe('1px');
  });

  it('never touches a row an ad is in alone, or one with nothing folded', async () => {
    const ad = newPost(id(0), { ad: true });
    const plain = newPost(id(1));
    document.body.append(timeline(row(ad), row(plain)));
    fold(ad, 0, 'hide');
    await settled();
    expect([ad, plain].map(shown)).toEqual([true, true]);
    expect([ad, plain].map(floor)).not.toContain('1px');
  });

  it('draws the line away from X’s ::before on the new client, and where it was on the old', () => {
    const drawn = (pseudo: string) =>
      [...css.matchAll(/([^{}]+)\{[^{}]*content: attr\(data-eleven-label\)/g)]
        .flatMap((match) => (match[1] ?? '').split(/,\n/))
        .map((selector) => selector.replace(/\/\*[\s\S]*?\*\//g, '').trim())
        .filter((selector) => selector.endsWith(pseudo))
        .map((selector) => selector.slice(0, -pseudo.length));
    const post = newPost(id(0));
    const cell = oldCell(1);
    document.body.append(timeline(row(post)), cell);
    fold(post, 0);
    fold(cell, 1);
    const matches = (el: Element, pseudo: string) => drawn(pseudo).some((s) => el.matches(s));
    expect([matches(post, '::before'), matches(post, '::after')]).toEqual([false, true]);
    expect([matches(cell, '::before'), matches(cell, '::after')]).toEqual([true, false]);
  });
});
