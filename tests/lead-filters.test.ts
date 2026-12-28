// Reply triage, Bots and Reposts through their own run(), on pages of both of X's clients: what
// they fold, where they don't, and what they draw on a post.
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { restore } from '../src/core/collapse.ts';
import { h, watch } from '../src/core/dom.ts';
import {
  type Feature,
  type OptionSchema,
  type OptionValue,
  settingsOn,
} from '../src/core/feature.ts';
import { LISTS_KEY } from '../src/core/lists.ts';
import { updatePeople } from '../src/core/people.ts';
import { parseRoute, type Route } from '../src/core/route.ts';
import { resolve } from '../src/core/settings.ts';
import { addTweets, type TweetMeta } from '../src/core/tweets.ts';
import { addUsers } from '../src/core/users.ts';
import bots from '../src/features/bots/index.ts';
import replyTriage from '../src/features/reply-triage/index.ts';
import reposts from '../src/features/reposts/index.ts';
import type { XClient } from '../src/x/client.ts';
import { setXPage, xPage } from '../src/x/page.ts';
import { focusedPost, leftMenu, post as newPost, quote, row, timeline } from './helpers/x-new.ts';

let next = BigInt(Date.now() - 1288834974657) << 22n;
const newId = () => {
  next += 1n << 40n; // Minutes apart, so that no reply is inhumanly fast.
  return String(next);
};
/** Past the observers, and the features' and folding's microtasks. */
const settled = () => new Promise((resolve) => setTimeout(resolve));

/** An ordinary stranger with no check. */
const tweet = (facts: Partial<TweetMeta> = {}): TweetMeta => {
  const id = facts.id ?? newId();
  const made: TweetMeta = {
    id,
    authorId: `9${id}`,
    handle: `u${id.slice(-12)}`,
    blueVerified: false,
    orgVerified: false,
    following: false,
    followedBy: false,
    text: 'some words',
    ...facts,
  };
  addTweets([made]);
  return made;
};

interface Drawn {
  repostedBy?: string;
  quoting?: string;
  ad?: boolean;
}

const oldCell = ({ id, handle }: TweetMeta, { repostedBy }: Drawn = {}, focused = false) =>
  h(
    'div',
    { 'data-testid': 'cellInnerDiv' },
    h(
      'article',
      { 'data-testid': 'tweet', role: 'article', tabindex: focused ? '-1' : '0' },
      repostedBy !== undefined &&
        h('a', { href: `/${repostedBy}` }, h('span', { 'data-testid': 'socialContext' }, 'line')),
      h('a', { href: `/${handle}/status/${id}` }, h('time')),
    ),
  );

const client = () => xPage().client;

/** A post in a row of its own, as the current client draws it. */
const rowOf = (meta: TweetMeta, drawn: Drawn = {}) =>
  client() === 'old'
    ? oldCell(meta, drawn)
    : row(
        newPost(meta.id, {
          handle: meta.handle,
          repostedBy: drawn.repostedBy,
          ad: drawn.ad,
          quoting: drawn.quoting ? quote(newId(), drawn.quoting) : undefined,
        }),
      );

/** The post the page is about, in its row. It quotes another post on the new client. */
const focusedRow = (meta: TweetMeta) => {
  if (client() === 'old') return oldCell(meta, {}, true);
  const el = focusedPost(quote('901'));
  el.querySelector('article')?.append(
    h('a', { href: `/${meta.handle}/status/${meta.id}/analytics` }, '12 views'),
  );
  return row(el);
};

const menuFor = (handle: string) =>
  client() === 'old'
    ? h('nav', {}, h('a', { 'data-testid': 'AppTabBar_Profile_Link', href: `/${handle}` }))
    : leftMenu(handle);

/** Home's tabs, the way the new client marks them; `open` is the selected one. */
const homeTabs = (open: string) =>
  h(
    'div',
    { role: 'tablist' },
    ...['for-you', 'following', '1234'].map((name) =>
      h('button', {
        role: 'tab',
        'data-pinned-timeline': name,
        'aria-selected': String(name === open),
      }),
    ),
  );

const list = timeline();
/** Puts rows on the page, X's way: the old client has them in a div. */
const show = (...rows: HTMLElement[]) => {
  list.replaceChildren(...rows);
  if (!list.isConnected) document.body.append(list);
};

/** The post element (or the focused post's) of a post on the page. */
const elOf = (meta: TweetMeta) =>
  [...document.querySelectorAll<HTMLElement>(xPage().post)].find(
    (el) => xPage().idOf(el) === meta.id,
  ) as HTMLElement;

/** What a feature did to a post: its line, 'label:…', 'open', 'hidden', or nothing. */
const state = (meta: TweetMeta) => {
  const d = elOf(meta).dataset;
  if (d.elevenHidden !== undefined) return d.elevenHidden === 'answers' ? 'answer' : 'hidden';
  if (d.elevenLabelled !== undefined) return `label:${d.elevenLabel ?? ''}`;
  if (d.elevenCollapsed === undefined) return '';
  return d.elevenOpen === undefined ? (d.elevenLabel?.split(' · ')[1] ?? '') : 'open';
};

let stops: (() => void)[] = [];

/** Runs a feature the way the engine does, at an address. */
function start<O extends OptionSchema>(
  feature: Feature<O>,
  path: string,
  options: Record<string, OptionValue> = {},
) {
  const abort = new AbortController();
  const onRoute = new Set<(route: Route) => void>();
  const onData = new Set<() => void>();
  const at = (to: string) => {
    history.replaceState(null, '', to);
    const route = parseRoute(to);
    document.documentElement.dataset.elevenRoute = route.name;
    return route;
  };
  let route = at(path);
  const defaults = Object.entries(feature.options ?? {}).map(([key, o]) => [key, o.default]);
  const cleanup = feature.run?.({
    options: { ...Object.fromEntries(defaults), ...options } as never,
    signal: abort.signal,
    watch: (selector, callback) => watch(selector, callback, abort.signal),
    onRoute: (callback) => {
      onRoute.add(callback);
      callback(route);
    },
    onData: (callback) => onData.add(callback),
  });
  const stop = () => {
    abort.abort();
    onRoute.clear();
    onData.clear();
    cleanup?.();
  };
  stops.push(stop);
  return {
    stop,
    data: () => {
      for (const callback of onData) callback();
    },
    go: (to: string) => {
      route = at(to);
      for (const callback of onRoute) callback(route);
    },
  };
}

const pathOf = ({ handle, id }: TweetMeta) => `/${handle}/status/${id}`;

Object.assign(chrome.runtime, { sendMessage: vi.fn(async () => {}) });
// What the menu's colors ask; jsdom has none.
vi.stubGlobal('matchMedia', () => ({ matches: false }));

afterEach(async () => {
  for (const stop of stops) stop();
  stops = [];
  document.body.replaceChildren();
  list.replaceChildren();
  await settled();
  setXPage('old');
});

describe.each<XClient>(['old', 'new'])('Reply triage on the %s client', (which) => {
  beforeEach(() => setXPage(which));

  const line = () => {
    const el = document.querySelector<HTMLElement>('[data-eleven-summary]');
    if (!el) return undefined;
    expect(el).toBe(xPage().focused());
    return el.dataset.elevenSummary;
  };
  const hide = { filtered: 'hide' };

  it('folds replies below the post, by place or by chain, and not what is above it', async () => {
    const above = tweet();
    const root = tweet({ replyToId: above.id });
    const direct = tweet({ replyToId: root.id });
    const loose = tweet({ replyToId: '77' }); // X didn't send what it answers.
    const deep = tweet({ replyToId: direct.id, following: true });
    show(rowOf(above), focusedRow(root), rowOf(loose), rowOf(direct), rowOf(deep));
    start(replyTriage, pathOf(root), { highlight: false });
    await settled();
    expect(state(above)).toBe('');
    expect([loose, direct].map(state)).toEqual(['unverified', 'unverified']);

    // The focused post has gone, and X mounts them anew.
    show(rowOf(loose), rowOf(direct));
    await settled();
    expect([loose, direct].map(state)).toEqual(['unverified', 'unverified']);
  });

  it('leaves ads and replies it knows too little about alone', async () => {
    const root = tweet();
    const facts: Partial<TweetMeta>[] = [
      { promoted: true },
      { blueVerified: undefined },
      { following: undefined },
      { followedBy: undefined },
    ];
    const replies = facts.map((more) => tweet({ replyToId: root.id, ...more }));
    const unread: TweetMeta = { ...tweet(), id: newId() }; // No data for this one at all.
    show(focusedRow(root), ...[...replies, unread].map((r) => rowOf(r)));
    start(replyTriage, pathOf(root));
    await settled();
    expect([...replies, unread].map(state)).toEqual(['', '', '', '', '']);
    expect(document.querySelector('[data-eleven-highlight]')).toBeNull();
  });

  it('highlights people the reader follows, again on a new element, until it stops', async () => {
    const root = tweet();
    const friend = tweet({ replyToId: root.id, following: true });
    show(focusedRow(root), rowOf(friend));
    const { stop } = start(replyTriage, pathOf(root));
    expect(elOf(friend).dataset.elevenHighlight).toBe('');
    show(rowOf(friend));
    await settled();
    expect(elOf(friend).dataset.elevenHighlight).toBe('');
    stop();
    expect(elOf(friend).dataset.elevenHighlight).toBeUndefined();
  });

  it('gives the reader’s own reply back once X’s menu says who they are', async () => {
    const root = tweet();
    const mine = tweet({ replyToId: root.id, handle: `Me${which}` });
    const answered = tweet({ replyToId: root.id });
    tweet({ replyToId: answered.id, handle: `Me${which}` });
    const other = tweet({ replyToId: root.id });
    show(focusedRow(root), rowOf(mine), rowOf(answered), rowOf(other));
    start(replyTriage, pathOf(root));
    await settled();
    document.body.prepend(menuFor(`Me${which}`));
    await settled();
    expect([mine, answered, other].map(state)).toEqual(['', '', 'unverified']);
    // Also with the menu gone again, as under a dialog.
    document.querySelector('nav')?.remove();
    show(focusedRow(root), rowOf(mine));
    await settled();
    expect(state(mine)).toBe('');
  });

  it('says how many are hidden under the post, each time the post comes back', async () => {
    const root = tweet();
    const replies = [1, 2, 3].map(() => tweet({ replyToId: root.id }));
    show(focusedRow(root), ...replies.map((r) => rowOf(r)));
    start(replyTriage, pathOf(root), hide);
    await settled();
    expect(line()).toBe('3 replies hidden · show');
    show(rowOf(replies[2] as TweetMeta));
    await settled();
    expect(line()).toBeUndefined();
    show(focusedRow(root)); // Nothing else is mounted, and three are still hidden.
    await settled();
    expect(line()).toBe('3 replies hidden · show');
  });

  it('counts down as replies are restored, on the page or not, and goes at none', async () => {
    const root = tweet();
    const [a, b] = [tweet({ replyToId: root.id }), tweet({ replyToId: root.id })];
    show(focusedRow(root), rowOf(a), rowOf(b));
    start(replyTriage, pathOf(root), hide);
    await settled();
    restore(a.id);
    expect([line(), state(a)]).toEqual(['1 reply hidden · show', '']);
    show(focusedRow(root));
    await settled();
    restore(b.id);
    expect(line()).toBeUndefined();
  });

  it('drops a hidden reply from the count when new data spares it, mounted or not', async () => {
    const root = tweet();
    const replies = [tweet({ replyToId: root.id }), tweet({ replyToId: root.id })];
    show(focusedRow(root), ...replies.map((r) => rowOf(r)));
    const { data } = start(replyTriage, pathOf(root), hide);
    await settled();
    show(focusedRow(root));
    await settled();
    tweet({ replyToId: replies[0]?.id, handle: root.handle }); // The author answers one.
    data();
    expect(line()).toBe('1 reply hidden · show');
  });

  it('keeps a reply the reader opened, when the rest are hidden', async () => {
    const root = tweet();
    const [a, b] = [tweet({ replyToId: root.id }), tweet({ replyToId: root.id })];
    show(focusedRow(root), rowOf(a), rowOf(b));
    const first = start(replyTriage, pathOf(root));
    await settled();
    elOf(a).click();
    first.stop();
    const { data } = start(replyTriage, pathOf(root), hide);
    data(); // The same on every look.
    await settled();
    expect([state(a), state(b), line()]).toEqual(['open', 'hidden', '1 reply hidden · show']);
  });

  it('turns the hidden ones into lines on a click on the line, and only there', async () => {
    const root = tweet();
    const reply = tweet({ replyToId: root.id });
    show(focusedRow(root), rowOf(reply));
    start(replyTriage, pathOf(root), hide);
    await settled();
    const post = xPage().focused() as HTMLElement;
    const content = post.lastElementChild as HTMLElement;
    post.style.paddingBottom = '12px';
    content.getBoundingClientRect = () => ({ bottom: 200.4 }) as DOMRect;
    const click = (el: Element, clientY: number) =>
      el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, clientY }));
    let heard = 0;
    post.addEventListener('click', () => heard++);

    click(content, 100);
    click(content.querySelector('a') as Element, 100);
    click(post, 5); // The post's own padding.
    click(post, 205);
    expect([heard, state(reply)]).toEqual([4, 'hidden']);
    click(post, 212);
    expect([heard, state(reply), line()]).toEqual([4, 'unverified', undefined]);
  });

  it('starts over on another post, without what is still there of the last one', async () => {
    const root = tweet();
    const replies = [1, 2].map(() => tweet({ replyToId: root.id }));
    const loose = tweet({ replyToId: '78' });
    show(focusedRow(root), ...[...replies, loose].map((r) => rowOf(r)));
    const { go } = start(replyTriage, pathOf(root), hide);
    await settled();
    expect(line()).toBe('3 replies hidden · show');

    const [other] = replies as [TweetMeta];
    const answer = tweet({ replyToId: other.id });
    go(pathOf(other)); // X hasn't drawn it yet.
    expect(line()).toBeUndefined();
    show(rowOf(root), focusedRow(other), rowOf(answer));
    await settled();
    expect([line(), state(root)]).toEqual(['1 reply hidden · show', '']);
    go('/home');
    expect([line(), state(answer)]).toEqual([undefined, '']);
  });

  it('does nothing away from a post’s page', async () => {
    const root = tweet();
    const reply = tweet({ replyToId: root.id });
    show(rowOf(root), rowOf(reply));
    const { go } = start(replyTriage, '/home');
    for (const path of [
      '/search',
      '/someone',
      '/someone/with_replies',
      '/someone/reposts',
      '/i/lists/5',
      '/notifications',
    ]) {
      go(path);
      await settled();
      expect(state(reply)).toBe('');
    }
  });

  it('labels filtered replies with no summary line, keeps highlights, and leaves bots’ fold alone', async () => {
    const root = tweet();
    const unverified = tweet({ replyToId: root.id });
    const answer = tweet({ replyToId: unverified.id, blueVerified: true });
    const friend = tweet({ replyToId: root.id, following: true });
    const bot = tweet({ replyToId: root.id });
    await flag(bot);
    show(focusedRow(root), rowOf(unverified), rowOf(answer), rowOf(friend), rowOf(bot));

    start(bots, pathOf(root), { filtered: 'collapse' });
    const triage = start(replyTriage, pathOf(root), { filtered: 'label', followView: false });
    await settled();

    expect([unverified, answer, friend, bot].map(state)).toEqual([
      'label:unverified account',
      '',
      '',
      'flagged as spam',
    ]);
    expect(elOf(friend).dataset.elevenHighlight).toBe('');
    expect(elOf(bot).dataset.elevenLabelled).toBeUndefined();
    expect(line()).toBeUndefined();
    triage.stop();

    if (which === 'old') {
      // On the old client, followView is on by default and offers "People you follow · N" on Label.
      start(replyTriage, pathOf(root), { filtered: 'label' });
      await settled();
      expect(line()).toBe('People you follow · 1');
    }
  });
});

const flag = (...accounts: TweetMeta[]) =>
  chrome.storage.local.set({
    [LISTS_KEY]: {
      version: 1,
      updated: 'now',
      lists: [
        {
          source: 'https://example.com',
          reason: 'spam',
          strict: accounts.map((t) => t.authorId).join('\n'),
          rest: '',
        },
      ],
    },
  });

describe.each<XClient>(['old', 'new'])('Bots and AI slop on the %s client', (which) => {
  beforeEach(() => setXPage(which));

  it('folds a flagged account and spares ads, people who may be followed, and the reader', async () => {
    const flagged = tweet();
    const spared = [
      tweet({ promoted: true }),
      tweet({ following: true }),
      tweet({ following: undefined }),
      tweet({ handle: `Bot${which}` }),
    ];
    const all = [flagged, ...spared];
    await flag(...all);
    show(...all.map((t) => rowOf(t)));
    start(bots, '/search');
    await settled();
    document.body.prepend(menuFor(`Bot${which}`));
    for (let round = 0; round < 2; round++) {
      await settled();
      expect(all.map(state)).toEqual(['flagged as spam', '', '', '', '']);
      show(...all.map((t) => rowOf(t)));
    }
  });

  it('folds where X’s requests are paced, everywhere on the old client', async () => {
    const flagged = tweet();
    await flag(flagged);
    document.body.append(homeTabs('for-you'));
    show(rowOf(flagged));
    const { go } = start(bots, '/home');
    await settled();
    const where = async (path: string) => {
      go(path);
      await settled();
      return state(flagged) !== '';
    };
    for (const path of [
      '/home',
      '/search',
      '/a/status/5',
      '/a/status/5/photo/1',
      '/i/lists/5',
      '/i/lists/5/',
      '/a/with_replies',
      '/a/with_replies/',
      '/a/reposts',
      '/a/reposts/',
    ]) {
      expect(await where(path), path).toBe(true);
    }
    const left = [
      '/i/lists/5/members',
      '/i/lists/5/followers',
      '/i/lists/5/info',
      '/i/lists/create',
      '/a',
      '/a/likes',
      '/a/media',
      '/a/highlights',
      '/a/articles',
      '/a/followers',
      '/a/following',
      '/a/verified_followers',
      '/a/status/5/quotes',
      '/explore',
    ];
    for (const path of [...left, '/notifications', '/i/communities/5']) {
      expect(await where(path), path).toBe(which === 'old');
    }
    expect(await where('/i/bookmarks')).toBe(false);
  });

  it('spares the profile owner on their own profile, while filtering flagged others', async () => {
    const owner = tweet({ handle: `Owner${which}` });
    const bot = tweet();
    await flag(owner, bot);
    show(rowOf(owner), rowOf(bot, { repostedBy: owner.handle }));
    const { go } = start(bots, `/${owner.handle}`);
    for (const path of [`/${owner.handle}/with_replies`, `/${owner.handle}/reposts`]) {
      go(path);
      await settled();
      expect([owner, bot].map(state), path).toEqual(['', 'flagged as spam']);
    }
  });

  it('labels flagged posts and yields to reply-triage when reply-triage collapses or hides', async () => {
    const root = tweet();
    const flaggedVerified = tweet({ replyToId: root.id, blueVerified: true });
    const flaggedUnverified = tweet({ replyToId: root.id });
    const answer = tweet({ replyToId: flaggedVerified.id, blueVerified: true });
    await flag(flaggedVerified, flaggedUnverified);
    show(focusedRow(root), rowOf(flaggedVerified), rowOf(answer), rowOf(flaggedUnverified));

    // Bots labels, reply-triage collapses: bots' label stays on verified, yields on unverified.
    start(bots, pathOf(root), { filtered: 'label' });
    const triage = start(replyTriage, pathOf(root), { filtered: 'collapse' });
    await settled();
    expect([flaggedVerified, answer, flaggedUnverified].map(state)).toEqual([
      'label:account flagged as spam',
      '',
      'unverified',
    ]);
    expect(elOf(flaggedUnverified).dataset.elevenLabelled).toBeUndefined();
    expect(elOf(flaggedUnverified).dataset.elevenCollapsed).toBe('reply-triage');

    // Switching reply-triage off brings bots' label back without waiting for new data or remount.
    triage.stop();
    await settled();
    expect(state(flaggedUnverified)).toBe('label:account flagged as spam');
  });

  it('re-labels a reply when reply-triage releases it on new data, and when its folded parent opens', async () => {
    const root = tweet();
    const parent = tweet({ replyToId: root.id });
    const labelledAnswer = tweet({ replyToId: parent.id, blueVerified: true });
    const both = tweet({ replyToId: root.id });
    await flag(labelledAnswer, both);
    show(focusedRow(root), rowOf(parent), rowOf(labelledAnswer), rowOf(both));

    start(bots, pathOf(root), { filtered: 'label' });
    const triage = start(replyTriage, pathOf(root), { filtered: 'collapse' });
    await settled();
    expect([parent, labelledAnswer, both].map(state)).toEqual([
      'unverified',
      'answer',
      'unverified',
    ]);

    // Author answers `both`, so reply-triage releases it: bots' label comes back.
    tweet({ replyToId: both.id, handle: root.handle });
    triage.data();
    await settled();
    expect(state(both)).toBe('label:account flagged as spam');

    // Reader opens `parent`, revealing its hidden answer: bots' label comes back on the answer.
    elOf(parent).click();
    await settled();
    expect([parent, labelledAnswer].map(state)).toEqual(['open', 'label:account flagged as spam']);
  });

  it('re-labels a repost when a per-person repost rule changes from Collapse to Show', async () => {
    document.body.append(homeTabs('for-you'));
    const original = tweet();
    tweet({ repostOf: original.id, handle: 'Ann', authorId: '550' });
    addUsers([{ id: '550', handle: 'Ann' }]);
    await flag(original);
    updatePeople(() => ({ 550: { handle: 'Ann', reposts: 'collapse' } }));
    try {
      show(rowOf(original, { repostedBy: 'Ann' }));
      start(bots, '/home', { filtered: 'label' });
      start(reposts, '/home', { reposts: 'show' });
      await settled();
      expect(elOf(original).dataset.elevenCollapsed).toBe('reposts');
      expect(elOf(original).dataset.elevenLabelled).toBeUndefined();

      updatePeople(() => ({ 550: { handle: 'Ann', reposts: 'show' } }));
      await settled();
      expect(state(original)).toBe('label:account flagged as spam');
    } finally {
      updatePeople(() => ({}));
    }
  });

  it('keeps an opened or restored post visible when Bots turns off while Reposts is set to Hide', async () => {
    document.body.append(homeTabs('for-you'));
    const openedPost = tweet();
    const restoredPost = tweet();
    tweet({ repostOf: openedPost.id, handle: 'Ann', authorId: '550' });
    tweet({ repostOf: restoredPost.id, handle: 'Ann', authorId: '550' });
    addUsers([{ id: '550', handle: 'Ann' }]);
    await flag(openedPost, restoredPost);

    show(rowOf(openedPost, { repostedBy: 'Ann' }), rowOf(restoredPost, { repostedBy: 'Ann' }));
    const botsRun = start(bots, '/home', { filtered: 'collapse' });
    await settled();
    start(reposts, '/home', { reposts: 'hide' });
    await settled();
    expect([openedPost, restoredPost].map(state)).toEqual(['flagged as spam', 'flagged as spam']);

    // Reader opens the first from its line, and restores the second from the settings list.
    elOf(openedPost).click();
    restore(restoredPost.id);
    await settled();
    expect([openedPost, restoredPost].map(state)).toEqual(['open', '']);

    // Bots is switched off: Reposts (Hide) is rechecked and must leave both visible.
    botsRun.stop();
    await settled();
    expect(elOf(openedPost).dataset.elevenHidden).toBeUndefined();
    expect(elOf(restoredPost).dataset.elevenHidden).toBeUndefined();
    expect([openedPost, restoredPost].map(state)).toEqual(['', '']);
  });
});

describe('Home’s tabs on the new client', () => {
  beforeEach(() => setXPage('new'));

  const select = (name: string) => {
    for (const tab of document.querySelectorAll('[role="tab"]')) {
      tab.setAttribute('aria-selected', String(tab.getAttribute('data-pinned-timeline') === name));
    }
  };

  it('filters For you and Following, and not a pinned list or a Home without tabs yet', async () => {
    const flagged = tweet();
    const quoting = tweet({ quoteOf: tweet().id });
    await flag(flagged);
    show(rowOf(flagged), rowOf(quoting));
    start(bots, '/home');
    start(reposts, '/home', { quotes: 'collapse' });
    const folded = () => [flagged, quoting].map((t) => state(t) !== '');
    await settled();
    expect(folded()).toEqual([false, false]);

    document.body.prepend(homeTabs('following'));
    await settled();
    expect(folded()).toEqual([true, true]);
    select('1234');
    await settled();
    expect(folded()).toEqual([false, false]);
    select('for-you');
    await settled();
    expect(folded()).toEqual([true, true]);
    document.querySelector('[role="tablist"]')?.remove();
    show(rowOf(flagged), rowOf(quoting));
    await settled();
    expect(folded()).toEqual([true, true]);
  });
});

describe.each<XClient>(['old', 'new'])('Reposts and quotes on the %s client', (which) => {
  beforeEach(() => {
    setXPage(which);
    document.body.append(homeTabs('following'));
  });
  afterEach(() => {
    updatePeople(() => ({}));
    document.getElementById('eleven-menu-host')?.remove();
  });

  /** A post, reposted by each of `by`, newest last. */
  const reposted = (...by: string[]) => {
    const original = tweet();
    for (const handle of by)
      tweet({ repostOf: original.id, handle, authorId: `55${by.indexOf(handle)}` });
    return original;
  };
  const control = () => document.querySelector<HTMLElement>('[data-eleven-reposts]');

  it('folds a repost by who the line names, whoever reposted it last', async () => {
    updatePeople(() => ({ 550: { handle: 'Ann', reposts: 'hide' } }));
    addUsers([{ id: '550', handle: 'Ann' }]);
    const post = reposted('Ann', 'Ben');
    show(rowOf(post, { repostedBy: 'Ann' }));
    start(reposts, '/home');
    await settled();
    expect(elOf(post).dataset.elevenHidden).toBe('reposts');
    expect(control()?.dataset.elevenReposts).toBe('Reposts from @Ann');

    show(rowOf(post, { repostedBy: 'Ben' }));
    await settled();
    expect(elOf(post).dataset.elevenLabel).toBe('Reposted by @Ben · show');
    show(rowOf(post)); // The same post, in the timeline for itself.
    await settled();
    expect([state(post), control()]).toEqual(['', null]);
  });

  it('leaves alone what it can’t tell: no data, nobody by that name, an ad, their own', async () => {
    const own = tweet();
    tweet({ repostOf: own.id, handle: own.handle, authorId: own.authorId });
    const cases: [TweetMeta, string][] = [
      [{ ...tweet(), id: newId() }, 'Ann'],
      [tweet(), 'Nobody'],
      [tweet({ promoted: true }), 'Ann'],
      [own, own.handle],
    ];
    show(...cases.map(([post, repostedBy]) => rowOf(post, { repostedBy })));
    start(reposts, '/home');
    await settled();
    expect(cases.map(([post]) => state(post))).toEqual(['', '', '', '']);
    expect(control()).toBeNull();
  });

  it('folds a quote, and not one of their own post', async () => {
    const quoter = tweet({ quoteOf: tweet().id });
    const mine = tweet();
    const self = tweet({ quoteOf: mine.id, handle: mine.handle });
    show(rowOf(quoter), rowOf(self));
    start(reposts, '/home', { quotes: 'collapse' });
    await settled();
    expect(elOf(quoter).dataset.elevenLabel).toBe(`Quote post by @${quoter.handle} · show`);
    expect(state(self)).toBe('');
  });

  it('filters Home and lists on both clients, and nothing else', async () => {
    const post = reposted('Ann');
    show(rowOf(post, { repostedBy: 'Ann' }));
    const { go } = start(reposts, '/home');
    const at = async (path: string) => {
      go(path);
      await settled();
      return [state(post) !== '', control() !== null];
    };
    for (const path of ['/home', '/i/lists/5', '/i/lists/5/']) {
      expect(await at(path), path).toEqual([true, true]);
    }
    for (const path of ['/i/lists/5/members', '/i/lists/5/followers', '/i/lists/create']) {
      expect(await at(path), path).toEqual([which === 'old', which === 'old']);
    }
    for (const path of ['/search', '/a', '/a/with_replies', '/a/reposts', '/a/status/5']) {
      expect(await at(path), path).toEqual([false, false]);
    }
  });

  it('opens the menu for a person from the link on the line, at the pointer', async () => {
    const post = reposted('Ann');
    show(rowOf(post, { repostedBy: 'Ann' }));
    start(reposts, '/home', { reposts: 'show' });
    await settled();
    const box = control() as HTMLElement;
    const above = which === 'old' ? 0 : 12;
    box.style.padding = `${above}px 16px`;
    box.getBoundingClientRect = () => ({ left: 100, right: 698, top: 300 }) as DOMRect;
    const click = (x: number, y: number, el: Element = box) => {
      document.getElementById('eleven-menu-host')?.remove();
      const at = { bubbles: true, cancelable: true, clientX: x, clientY: y };
      return [
        el.dispatchEvent(new MouseEvent('click', at)),
        document.getElementById('eleven-menu-host') !== null,
      ];
    };
    expect(click(690, 320)).toEqual([true, false]); // Side padding.
    expect(click(600, 340)).toEqual([true, false]); // Below the line.
    if (which === 'new') expect(click(600, 305)).toEqual([true, false]); // Above it.
    expect(click(600, 320, box.querySelector('a') as Element)).toEqual([true, false]);
    expect(click(600, 320)).toEqual([false, true]);
    // With larger top padding on an unlabelled post, the 16px link still responds past 28px.
    if (which === 'new') {
      box.style.padding = '20px 16px';
      expect(click(600, 332)).toEqual([false, true]);
      expect(click(600, 340)).toEqual([true, false]);
      box.style.padding = `${above}px 16px`;
      expect(click(600, 320)).toEqual([false, true]);
    }
    const menu = document
      .getElementById('eleven-menu-host')
      ?.shadowRoot?.querySelector<HTMLElement>('.menu');
    expect(menu?.getAttribute('aria-label')).toBe('Rules for @Ann');
    expect(menu?.style.top).toBe('334px');
  });

  it('opens a folded repost on a click on its line, and no menu', async () => {
    const post = reposted('Ann');
    show(rowOf(post, { repostedBy: 'Ann' }));
    start(reposts, '/home');
    await settled();
    elOf(post).click();
    expect(state(post)).toBe('open');
    expect(document.getElementById('eleven-menu-host')).toBeNull();
  });
});

describe('several posts in one row of the new client', () => {
  beforeEach(() => {
    setXPage('new');
    document.body.append(homeTabs('for-you'));
  });

  it('are treated one by one', async () => {
    const first = tweet();
    const second = tweet({ replyToId: first.id, quoteOf: tweet().id });
    const third = tweet({ replyToId: second.id });
    await flag(third);
    const mount = () => {
      const posts = [first, second, third].map((t) => newPost(t.id, { handle: t.handle }));
      show(row(...posts));
    };
    mount();
    start(bots, '/home');
    start(reposts, '/home', { quotes: 'hide' });
    for (let round = 0; round < 2; round++) {
      await settled();
      expect([first, second, third].map(state)).toEqual(['', 'hidden', 'flagged as spam']);
      mount();
    }
  });

  it('knows a quote of their own post by the quote’s address when X left its author out', async () => {
    const quoteOf = newId();
    const self = tweet({ quoteOf });
    show(row(newPost(self.id, { handle: self.handle, quoting: quote(quoteOf, self.handle) })));
    start(reposts, '/home', { quotes: 'collapse' });
    await settled();
    expect(state(self)).toBe('');
  });

  it('folds one post in a profile replies row without hiding the other or breaking the row', async () => {
    const coreCss = readFileSync('src/core/core.css', 'utf8');
    const style = h('style', {}, coreCss);
    document.head.append(style);
    document.documentElement.classList.add('eleven');
    try {
      const answered = tweet();
      const answer = tweet({ replyToId: answered.id, handle: 'ProfileOwner' });
      const otherAnswered = tweet();
      const flaggedAnswer = tweet({ replyToId: otherAnswered.id });
      await flag(answered, flaggedAnswer);

      const mount = () =>
        show(
          row(
            newPost(answered.id, { handle: answered.handle }),
            newPost(answer.id, { handle: answer.handle }),
          ),
          row(
            newPost(otherAnswered.id, { handle: otherAnswered.handle }),
            newPost(flaggedAnswer.id, { handle: flaggedAnswer.handle }),
          ),
        );
      mount();
      const first = start(bots, '/ProfileOwner/with_replies', { filtered: 'collapse' });
      for (let round = 0; round < 2; round++) {
        await settled();
        expect([answered, answer].map(state)).toEqual(['flagged as spam', '']);
        expect(getComputedStyle(elOf(answer)).display).not.toBe('none');
        expect(getComputedStyle(xPage().row(elOf(answered)) as Element).minHeight).toBe('1px');
        mount();
      }
      first.stop();

      // Hide: hiding the answered post keeps the answer visible; hiding the trailing post gives
      // the remaining visible post the row's bottom divider.
      mount();
      start(bots, '/ProfileOwner/with_replies', { filtered: 'hide' });
      await settled();
      expect([answered, answer, otherAnswered, flaggedAnswer].map(state)).toEqual([
        'hidden',
        '',
        '',
        'hidden',
      ]);
      expect(getComputedStyle(elOf(answered)).display).toBe('none');
      expect(getComputedStyle(elOf(answer)).display).not.toBe('none');
      expect(getComputedStyle(elOf(otherAnswered)).display).not.toBe('none');
      expect(getComputedStyle(elOf(otherAnswered)).borderBottomStyle).toBe('solid');
      expect(getComputedStyle(elOf(flaggedAnswer)).display).toBe('none');
      expect(getComputedStyle(xPage().row(elOf(answered)) as Element).minHeight).toBe('1px');
    } finally {
      style.remove();
      document.documentElement.classList.remove('eleven');
    }
  });

  it('declares timeline pacing on the new client when Bots or Reposts is on, and not on Label', () => {
    const botsOnly = settingsOn(
      resolve({ features: { bots: { on: true }, reposts: { on: false } } }, [bots, reposts]),
      [bots, reposts],
      'new',
    );
    expect(bots.page?.(botsOnly.features.bots?.options as never)?.pace).toContain('timeline');

    const botsLabel = settingsOn(
      resolve(
        { features: { bots: { on: true, opts: { filtered: 'label' } }, reposts: { on: false } } },
        [bots, reposts],
      ),
      [bots, reposts],
      'new',
    );
    expect(bots.page?.(botsLabel.features.bots?.options as never)?.pace).toEqual([]);

    const triageLabel = settingsOn(
      resolve({ features: { 'reply-triage': { on: true, opts: { filtered: 'label' } } } }, [
        replyTriage,
      ]),
      [replyTriage],
      'new',
    );
    expect(
      replyTriage.page?.(triageLabel.features['reply-triage']?.options as never)?.pace,
    ).toEqual([]);

    const repostsOnly = settingsOn(
      resolve(
        { features: { bots: { on: false }, reposts: { on: true, opts: { reposts: 'collapse' } } } },
        [bots, reposts],
      ),
      [bots, reposts],
      'new',
    );
    expect(reposts.page?.(repostsOnly.features.reposts?.options as never)?.pace).toContain(
      'timeline',
    );
  });
});

describe('the styles of the lead filters', () => {
  const read = (path: string) => readFileSync(path, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  const sheets = ['core/core.css', 'features/reposts/style.css', 'features/reply-triage/style.css'];
  const css = sheets.map((path) => read(`src/${path}`)).join('\n');

  /** Which of Eleven's texts (`attr(…)`) could draw on an element's ::after, pointer over it. */
  const texts = (el: Element) =>
    [...css.matchAll(/([^{}]+)\{[^{}]*content: attr\((data-[\w-]+)\)/g)]
      .filter(([, selectors = '']) =>
        selectors
          .split(/,\s*\n/)
          .map((s) => s.trim())
          .filter((s) => s.endsWith('::after'))
          .some((s) => el.matches(s.replace(/::after$/, '').replace(/:hover/g, ''))),
      )
      .map(([, , name]) => name);

  beforeEach(() => {
    document.documentElement.classList.add('eleven', 'eleven-reposts');
  });
  afterEach(() => {
    document.documentElement.className = '';
  });

  it('never draw the link of a repost and a collapsed line on the same ::after', async () => {
    setXPage('new');
    document.body.append(homeTabs('for-you'));
    const post = tweet();
    tweet({ repostOf: post.id, handle: 'Ann', authorId: '550' });
    show(rowOf(post, { repostedBy: 'Ann' }));
    start(reposts, '/home');
    await settled();
    expect(texts(elOf(post))).toEqual(['data-eleven-label']);
    elOf(post).click();
    await settled();
    expect(texts(elOf(post))).toEqual(['data-eleven-reposts']);
  });

  it('keeps the label reason visible alongside the repost hover link, and opens the menu from the strip', async () => {
    setXPage('new');
    document.body.append(homeTabs('for-you'));
    const post = tweet();
    await flag(post);
    tweet({ repostOf: post.id, handle: 'Ann', authorId: '550' });
    show(rowOf(post, { repostedBy: 'Ann' }));
    start(bots, '/home', { filtered: 'label' });
    start(reposts, '/home', { reposts: 'show' });
    await settled();
    const box = elOf(post);
    expect(box.dataset.elevenLabelled).toBe('bots');
    expect(box.dataset.elevenReposts).toBe('Reposts from @Ann');
    // The standalone top-right repost rule does not take ::after away from the label; instead,
    // hovering combines both in the strip via `attr(data-eleven-label) " · " attr(data-eleven-reposts)`.
    const contents = [...css.matchAll(/([^{}]+)\{[^{}]*content:\s*(attr\([^;]+);/g)]
      .filter(([, selectors = '']) =>
        selectors
          .split(/,\s*\n/)
          .map((s) => s.trim())
          .filter((s) => s.endsWith('::after'))
          .some((s) => box.matches(s.replace(/::after$/, '').replace(/:hover/g, ''))),
      )
      .map(([, , value]) => value?.trim());
    expect(contents).toEqual([
      'attr(data-eleven-label)',
      'attr(data-eleven-label) " · " attr(data-eleven-reposts)',
    ]);

    // Clicking anywhere across the full-width 28px strip (including outer 16px) opens the menu.
    box.style.padding = '40px 16px 12px';
    box.getBoundingClientRect = () => ({ left: 100, right: 698, top: 300 }) as DOMRect;
    document.getElementById('eleven-menu-host')?.remove();
    const hit = (clientX: number, clientY: number) => {
      document.getElementById('eleven-menu-host')?.remove();
      box.dispatchEvent(
        new MouseEvent('click', { bubbles: true, cancelable: true, clientX, clientY }),
      );
      return document.getElementById('eleven-menu-host') !== null;
    };
    expect(hit(104, 314)).toBe(true); // Outer left 16px of the 28px strip.
    expect(hit(600, 314)).toBe(true); // Middle of the 28px strip.
    expect(hit(694, 314)).toBe(true); // Outer right 16px of the 28px strip.
    expect(hit(600, 348)).toBe(false); // Below the strip.
    document.getElementById('eleven-menu-host')?.remove();
  });

  it('put the highlight on the post itself on the new client, on the article on the old', () => {
    document.documentElement.classList.add('eleven-reply-triage--highlight');
    const style = h('style', {}, css);
    document.head.append(style);
    const barred = (el: Element) => getComputedStyle(el).boxShadow.includes('inset');
    for (const which of ['old', 'new'] as const) {
      setXPage(which);
      const friend = tweet({ quoteOf: tweet().id });
      show(rowOf(friend, { quoting: 'pal' }));
      const el = elOf(friend);
      el.dataset.elevenHighlight = '';
      const inside = [...el.querySelectorAll('article')].map(barred);
      expect(barred(el)).toBe(which === 'new');
      expect(inside.every((on) => on === (which === 'old'))).toBe(true);
    }
    style.remove();
  });
});
