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
  rowAt,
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
    if (d.elevenLabelled !== undefined) return 'label';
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

  it('keeps a run in order when its first row leaves', async () => {
    const posts = mount(5);
    foldAll(posts);
    await settled();
    xPage().row(posts[0])?.remove();
    await settled();
    // The old client keeps a run's rows together, so the next one can draw the line. On the new
    // one it would grow a line's height above the reader; the run is one line, scrolled away.
    expect(state(posts.slice(1))).toEqual(
      client === 'old' ? ['group of 4', '-', '-', '-'] : ['-', '-', '-', '-'],
    );
  });

  it('keeps a whole group open once the reader opened it', async () => {
    const posts = mount(8);
    foldAll(posts.slice(0, 4));
    await settled();
    posts[0].click();
    await settled();
    // More of the same run, then the ones the reader clicked on leave.
    foldAll(posts);
    await settled();
    expect(state(posts)).toEqual(Array(8).fill('line'));
    for (const el of posts.slice(0, 4)) xPage().row(el)?.remove();
    await settled();
    foldAll(posts); // Any later pass of the feature.
    await settled();
    expect(state(posts.slice(4))).toEqual(Array(4).fill('line'));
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

  it('leaves a labelled post whole, out of runs and answers, and lets clicks through', async () => {
    addTweets([meta(0), meta(1), meta(2), meta(3, { replyToId: id(2) }), meta(4), meta(5)]);
    const posts = mount(6);
    fold(posts[0], 0);
    fold(posts[1], 1);
    expect(treat(posts[2], 'test', 'label', 'flagged as spam', id(2))).toBe(true);
    fold(posts[4], 4);
    fold(posts[5], 5);
    await settled();
    expect(state(posts)).toEqual(['line', 'line', 'label', '', 'line', 'line']);
    expect(filtered().map((entry) => entry.id)).not.toContain(id(2));

    let clicks = 0;
    posts[2].addEventListener('click', () => clicks++);
    posts[2].click();
    expect(clicks).toBe(1);
    expect(posts[2].dataset.elevenOpen).toBeUndefined();
    if (client === 'new') {
      expect(posts[2].hasAttribute('aria-labelledby')).toBe(true);
      expect(posts[2].hasAttribute('aria-label')).toBe(false);
    }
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

describe('what Eleven remembers of rows that scrolled away', () => {
  /** Each test's own list; `at` mounts post `i` at place `i`, folded if asked. */
  let list: HTMLElement;
  beforeEach(() => {
    setXPage('new');
    list = timeline();
    document.body.append(list);
  });

  const at = (i: number, treatment?: Treatment) => {
    const el = newPost(id(i), { handle: `user${i}` });
    const li = rowAt(i, el);
    const next = [...list.children].find((other) => Number(other.getAttribute('data-index')) > i);
    list.insertBefore(li, next ?? null);
    if (treatment) fold(el, i, treatment);
    return el;
  };
  const lines = <N extends number>(from: number, count: N) =>
    Array.from({ length: count }, (_, i) => at(from + i, 'collapse')) as HTMLElement[] as Posts<N>;
  const leave = async (...els: HTMLElement[]) => {
    for (const el of els) xPage().row(el)?.remove();
    await settled();
  };

  it('gives a run its line and count back wherever it is met again', async () => {
    const posts = lines(0, 5);
    await settled();
    await leave(...posts);
    const last = at(4, 'collapse');
    await settled();
    expect(state([last])).toEqual(['-']);
    const more = lines(0, 4);
    await settled();
    expect(state([...more, last])).toEqual(['group of 5', '-', '-', '-', '-']);
    // Replies X adds at the end are counted in.
    const added = at(5, 'collapse');
    await settled();
    expect(state([more[0], added])).toEqual(['group of 6', '-']);
  });

  it('counts a run on in the line it was met at, coming from below', async () => {
    at(8);
    const first = at(7, 'collapse');
    await settled();
    expect(state([first])).toEqual(['line']);
    const second = at(6, 'collapse');
    await settled();
    expect(state([second, first])).toEqual(['-', 'group of 2']);
    const [third, fourth] = lines(4, 2);
    await settled();
    expect(state([third, fourth, second, first])).toEqual(['-', '-', '-', 'group of 4']);
    first.click();
    await settled();
    expect(state([third, fourth, second, first])).toEqual(['line', 'line', 'line', 'line']);
  });

  it('doesn’t take a reply folded late for one met from below', async () => {
    const above = at(0);
    const below = at(1, 'collapse');
    await settled();
    fold(above, 0);
    await settled();
    expect(state([above, below])).toEqual(['line', 'line']);
  });

  it('leaves two lines two lines when their runs turn out to touch', async () => {
    const upper = lines(0, 3);
    await settled();
    await leave(...upper);
    const lower = lines(4, 3);
    await settled();
    const again = lines(0, 4);
    await settled();
    expect(state([...again, ...lower])).toEqual([
      ...['group of 4', '-', '-', '-'],
      ...['group of 3', '-', '-'],
    ]);
    again[0].click();
    await settled();
    expect(state([...again, ...lower])).toEqual([
      ...['line', 'line', 'line', 'line'],
      ...['group of 3', '-', '-'],
    ]);
  });

  it('leaves lines it has drawn as they are when they turn out to touch', async () => {
    const upper = lines(0, 2);
    await settled();
    await leave(...upper);
    const lower = lines(2, 2);
    await settled();
    const again = lines(0, 2);
    await settled();
    expect(state([...again, ...lower])).toEqual(['line', 'line', 'line', 'line']);
  });

  it('keeps a run through a feature’s pass, which lets go of a reply to treat it again', async () => {
    const posts = lines(0, 5);
    await settled();
    await leave(posts[0]);
    for (const [i, el] of posts.entries()) {
      if (!i) continue;
      release(el, 'test');
      fold(el, i);
    }
    await settled();
    expect(state(posts.slice(1))).toEqual(['-', '-', '-', '-']);
  });

  it.each<[string, () => void]>([
    ['restored', () => restore(id(0))],
    ['of a feature switched off', () => releaseAll('test')],
    ['on another page', () => history.replaceState(null, '', `/author/status/${id(998)}`)],
  ])('forgets a run whose line is gone from the page and %s', async (_, happen) => {
    const posts = lines(0, 5);
    await settled();
    await leave(posts[0]);
    happen();
    for (const [i, el] of posts.entries()) if (i) fold(el, i);
    await settled();
    expect(state(posts.slice(1))).toEqual(['group of 4', '-', '-', '-']);
  });

  it('starts over when X puts the replies in another order', async () => {
    const posts = lines(0, 5);
    await settled();
    await leave(...posts);
    // Sorted again: the one that drew the line is now far below, not on the page.
    const els = [3, 1, 4, 2].map((i) => newPost(id(i)));
    list.append(...els.map((el, place) => rowAt(place, el)));
    for (const [place, i] of [3, 1, 4, 2].entries()) fold(els[place], i);
    await settled();
    expect(state(els)).toEqual(['group of 4', '-', '-', '-']);
  });

  it('cuts a run at a reply that is shown again', async () => {
    const posts = lines(0, 8);
    await settled();
    restore(id(4));
    await settled();
    expect(state(posts)).toEqual(['group of 4', '-', '-', '-', '', 'group of 3', '-', '-']);
    restore(id(1));
    await settled();
    expect(state(posts).slice(0, 4)).toEqual(['line', '', 'line', 'line']);
  });

  it('cuts a run where a hidden post in it is shown again', async () => {
    const [a, b, c] = lines(0, 3);
    const hidden = at(3, 'hide');
    const [d, e] = lines(4, 2);
    await settled();
    const all = [a, b, c, hidden, d, e];
    expect(state(all)).toEqual(['group of 5', '-', '-', 'hidden', '-', '-']);
    restore(id(3));
    await settled();
    expect(state(all)).toEqual(['group of 3', '-', '-', '', 'line', 'line']);
  });

  it('keeps an answer hidden while the post it answers is folded, on the page or not', async () => {
    chain({}, {}, {});
    const root = at(0, 'collapse');
    const [answer, next] = [at(1), at(2)];
    await settled();
    expect(state([root, answer, next])).toEqual(['line', 'answer', 'answer']);
    await leave(root);
    expect(state([answer, next])).toEqual(['answer', 'answer']);

    // Coming back up, the answers’ rows mount first, and a feature may get to one before.
    await leave(answer, next);
    const second = at(2, 'collapse');
    await settled();
    const first = at(1);
    await settled();
    expect(state([first, second])).toEqual(['answer', 'answer']);
  });

  it.each<[string, () => void]>([
    ['restored', () => restore(id(0))],
    ['released with its feature', () => releaseAll('test')],
  ])('shows an answer when the post it answers, scrolled away, is %s', async (_, happen) => {
    chain({}, {});
    const root = at(0, 'hide');
    const answer = at(1);
    await settled();
    await leave(root);
    expect(state([answer])).toEqual(['answer']);
    happen();
    await settled();
    expect(state([answer])).toEqual(['']);
  });

  it('has features look again at an element X put another post in', async () => {
    const seen: (string | undefined)[] = [];
    const controller = new AbortController();
    const check = (el: HTMLElement) => {
      const now = xPage().idOf(el);
      seen.push(now);
      // Two features: the one that comes first wants the third post, the other the first.
      if (now === id(2)) treat(el, 'other', 'hide', '', id(2));
      else release(el, 'other');
      if (now === id(0)) treat(el, 'test', 'collapse', 'a · show', id(0));
      else release(el, 'test');
    };
    watch(xPage().post, check, controller.signal);
    const el = at(0);
    await settled();
    expect(state([el])).toEqual(['line']);
    for (const [i, expected] of [
      [2, 'hidden'],
      [1, ''],
    ] as const) {
      el.setAttribute('data-href', `/user${i}/status/${id(i)}`);
      await settled();
      expect(state([el])).toEqual([expected]);
    }
    controller.abort();
    releaseAll('other');
    expect(seen).toEqual([id(0), id(2), id(1)]);
  });
});

describe('a folded line with the keyboard', () => {
  let el: HTMLElement;
  let heard: string[];
  beforeEach(() => {
    setXPage('new');
    [el] = make(1);
    document.body.append(timeline(row(el)));
    heard = [];
    el.addEventListener('keydown', (event) => heard.push(event.key));
  });
  const press = (key: string, init: KeyboardEventInit = {}) => {
    const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init });
    el.dispatchEvent(event);
    return event.defaultPrevented;
  };

  it.each(['Enter', ' '])('opens with %j, and X hears nothing of it', (key) => {
    fold(el, 0);
    expect(press(key)).toBe(true);
    expect(state([el])).toEqual(['open']);
    // Still held down: the open post is X's again, but this press isn't.
    expect(press(key, { repeat: true })).toBe(true);
    expect(heard).toEqual([]);
    press(key);
    expect(heard).toEqual([key]);
  });

  it('leaves every other key, and posts that aren’t folded, to X', () => {
    press('Enter');
    fold(el, 0);
    press('j');
    press('Enter', { ctrlKey: true });
    expect(heard).toEqual(['Enter', 'j', 'Enter']);
    expect(state([el])).toEqual(['line']);
  });

  it('is called by its reason, and by X’s name again once shown', async () => {
    const before = el.getAttribute('aria-labelledby');
    const names = () => [el.getAttribute('aria-labelledby'), el.getAttribute('aria-label')];
    fold(el, 0);
    await settled();
    expect(names()).toEqual([null, '@user0 · show']);
    // X naming it anew while it is folded.
    el.setAttribute('aria-labelledby', 'other');
    fold(el, 0);
    await settled();
    expect(names()).toEqual([null, '@user0 · show']);
    release(el, 'test');
    await settled();
    expect(names()).toEqual(['other', null]);

    el.setAttribute('aria-labelledby', before ?? '');
    fold(el, 0);
    await settled();
    press('Enter');
    await settled();
    expect(names()).toEqual([before, null]);
    expect(el.dataset.elevenLabelledby).toBeUndefined();
  });

  it('names the line of a run, and leaves the rest of it alone', async () => {
    document.body.replaceChildren();
    const posts = make(3);
    document.body.append(timeline(...posts.map((post) => row(post))));
    foldAll(posts);
    await settled();
    expect(posts.map((post) => post.getAttribute('aria-label'))).toEqual([
      '3 replies collapsed · show',
      null,
      null,
    ]);
    expect(posts.map((post) => post.hasAttribute('aria-labelledby'))).toEqual([false, true, true]);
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
  });

  it('gives a row its divider when the post that had it is out of sight', async () => {
    const [a, b, c, d] = make(4);
    document.body.append(timeline(row(a, b, c), row(d)));
    const divided = () =>
      [a, b, c, d].map((el) => getComputedStyle(el).borderBottomStyle === 'solid');
    expect(divided()).toEqual([false, false, false, false]); // X's own, on c and d, isn't here.
    fold(c, 2, 'hide');
    expect(divided()).toEqual([false, true, false, false]);
    fold(b, 1, 'hide');
    expect(divided()).toEqual([true, false, false, false]);
    // A folded line has one of its own.
    fold(a, 0);
    expect(getComputedStyle(a).borderBottomWidth).toBe('0px');
    fold(c, 2);
    release(a, 'test');
    expect(divided()).toEqual([false, false, false, false]);
  });

  it('leaves an ad, and a post nothing folded, as they are', async () => {
    const ad = newPost(id(0), { ad: true });
    const plain = newPost(id(1));
    document.body.append(timeline(row(ad), row(plain)));
    fold(ad, 0, 'hide');
    await settled();
    expect([ad, plain].map(shown)).toEqual([true, true]);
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

  it('draws a label strip away from X’s ::before on the new client and on ::before on the old', () => {
    const drawn = (pseudo: string) =>
      [...css.matchAll(/([^{}]+)\{[^{}]*content: attr\(data-eleven-label\)/g)]
        .flatMap((match) => (match[1] ?? '').split(/,\n/))
        .map((selector) => selector.replace(/\/\*[\s\S]*?\*\//g, '').trim())
        .filter((selector) => selector.endsWith(pseudo))
        .map((selector) => selector.slice(0, -pseudo.length));
    const post = newPost(id(0));
    const cell = oldCell(1);
    document.body.append(timeline(row(post)), cell);
    treat(post, 'test', 'label', 'flagged as spam', id(0));
    treat(cell, 'test', 'label', 'flagged as spam', id(1));
    const matches = (el: Element, pseudo: string) => drawn(pseudo).some((s) => el.matches(s));
    expect([matches(post, '::before'), matches(post, '::after')]).toEqual([false, true]);
    expect([matches(cell, '::before'), matches(cell, '::after')]).toEqual([true, false]);
    // Post stays whole (neither the post nor its children are hidden).
    expect(shown(post)).toBe(true);
    expect([...post.children].every(shown)).toBe(true);
    expect([...cell.children].every(shown)).toBe(true);
    // When Catch-up's marker lands on the same cell, both show: marker on ::before, label on ::after.
    const catchUpCss = readFileSync('src/features/catch-up/style.css', 'utf8');
    document.documentElement.classList.add('eleven-catch-up');
    cell.dataset.elevenMarker = 'You’re caught up';
    expect(
      catchUpCss.includes('html.eleven-catch-up [data-eleven-marker]::before') &&
        cell.matches('html.eleven-catch-up [data-eleven-marker]'),
    ).toBe(true);
    expect([matches(cell, '::before'), matches(cell, '::after')]).toEqual([false, true]);
    expect(getComputedStyle(cell).display).toBe('flex');
    expect(getComputedStyle(cell).flexDirection).toBe('column');
    document.documentElement.classList.remove('eleven-catch-up');
  });
});
