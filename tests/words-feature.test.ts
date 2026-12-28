// Word filters through its own run(), on both of X's clients, plus pacing, judges, caching,
// streamed posts on the new client, and the settings editor.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { filtered, restore, skippedReplies, wouldFold } from '../src/core/collapse.ts';
import { h, watch } from '../src/core/dom.ts';
import {
  type Feature,
  type OptionSchema,
  type OptionValue,
  settingsOn,
} from '../src/core/feature.ts';
import { LISTS_KEY } from '../src/core/lists.ts';
import { parseRoute, type Route } from '../src/core/route.ts';
import { resolve } from '../src/core/settings.ts';
import { addTweets, type TweetMeta } from '../src/core/tweets.ts';
import {
  getCompiledWords,
  getWords,
  MAX_WORDS,
  updateWords,
  type WordEntry,
} from '../src/core/words.ts';
import bots from '../src/features/bots/index.ts';
import { features } from '../src/features/index.ts';
import replyTriage from '../src/features/reply-triage/index.ts';
import words from '../src/features/words/index.ts';
import { extractTweets } from '../src/page/extract.ts';
import { pages } from '../src/ui/settings/pages.ts';
import { wordFilters } from '../src/ui/settings/words.ts';
import type { XClient } from '../src/x/client.ts';
import { setXPage, xPage } from '../src/x/page.ts';
import { focusedPost, leftMenu, post as newPost, quote, row, timeline } from './helpers/x-new.ts';

const w = (text: string, opts?: Omit<WordEntry, 'text'>): WordEntry => ({ text, ...opts });

let next = BigInt(Date.now() - 1288834974657) << 22n;
const newId = () => {
  next += 1n << 40n;
  return String(next);
};
const settled = () => new Promise((resolve) => setTimeout(resolve));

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
    text: 'ordinary post',
    ...facts,
  };
  addTweets([made]);
  return made;
};

const client = () => xPage().client;

const oldCell = ({ id, handle }: TweetMeta, focused = false) =>
  h(
    'div',
    { 'data-testid': 'cellInnerDiv' },
    h(
      'article',
      { 'data-testid': 'tweet', role: 'article', tabindex: focused ? '-1' : '0' },
      h('a', { href: `/${handle}/status/${id}` }, h('time')),
    ),
  );

const rowOf = (meta: TweetMeta, opts: { ad?: boolean; quoting?: string } = {}) =>
  client() === 'old'
    ? oldCell(meta)
    : row(
        newPost(meta.id, {
          handle: meta.handle,
          ad: opts.ad,
          quoting: opts.quoting ? quote(opts.quoting) : undefined,
        }),
      );

const focusedRow = (meta: TweetMeta) => {
  if (client() === 'old') return oldCell(meta, true);
  const el = focusedPost();
  el.querySelector('article')?.append(
    h('a', { href: `/${meta.handle}/status/${meta.id}/analytics` }, '12 views'),
  );
  return row(el);
};

const menuFor = (handle: string) =>
  client() === 'old'
    ? h('nav', {}, h('a', { 'data-testid': 'AppTabBar_Profile_Link', href: `/${handle}` }))
    : leftMenu(handle);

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
const show = (...rows: HTMLElement[]) => {
  list.replaceChildren(...rows);
  if (!list.isConnected) document.body.append(list);
};

const elOf = (meta: TweetMeta) =>
  [...document.querySelectorAll<HTMLElement>(xPage().post)].find(
    (el) => xPage().idOf(el) === meta.id,
  ) as HTMLElement;

const state = (meta: TweetMeta) => {
  const d = elOf(meta).dataset;
  if (d.elevenHidden !== undefined) return d.elevenHidden === 'answers' ? 'answer' : 'hidden';
  if (d.elevenLabelled !== undefined) return `label:${d.elevenLabel ?? ''}`;
  if (d.elevenCollapsed === undefined) return '';
  return d.elevenOpen === undefined ? (d.elevenLabel ?? '') : 'open';
};

let stops: (() => void)[] = [];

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
const flagBot = (...accounts: TweetMeta[]) =>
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

Object.assign(chrome.runtime, { sendMessage: vi.fn(async () => {}) });

afterEach(async () => {
  for (const stop of stops) stop();
  stops = [];
  await updateWords(() => []);
  document.body.replaceChildren();
  list.replaceChildren();
  await settled();
  setXPage('old');
});

describe('feature registration and pacing', () => {
  it('registers right after bots and before reply-triage, on by default on both clients', () => {
    const ids = features.map((f) => f.id);
    expect(ids.indexOf('words')).toBe(ids.indexOf('bots') + 1);
    expect(ids.indexOf('words')).toBeLessThan(ids.indexOf('reply-triage'));
    expect(words.default).toBe(true);
    expect(words.newClient).toBe(true);
  });

  it('declares timeline and replies pacing only when active and shortening the page', () => {
    updateWords(() => []);
    expect(words.page?.({ filtered: 'collapse' })).toEqual({ pace: [] });
    expect(words.page?.({ filtered: 'hide' })).toEqual({ pace: [] });
    expect(words.page?.({ filtered: 'label' })).toEqual({ pace: [] });

    // Only invalid patterns cannot shorten a page.
    updateWords(() => [w('/[unclosed/i'), w('/foo/g')]);
    expect(words.page?.({ filtered: 'collapse' })).toEqual({ pace: [] });

    updateWords(() => [w('MRR')]);
    expect(words.page?.({ filtered: 'collapse' })).toEqual({ pace: ['timeline', 'replies'] });
    expect(words.page?.({ filtered: 'hide' })).toEqual({ pace: ['timeline', 'replies'] });
    expect(words.page?.({ filtered: 'label' })).toEqual({ pace: [] });

    // Works on the new client too.
    const onNew = settingsOn(resolve({}, [words]), [words], 'new');
    expect(onNew.features.words?.on).toBe(true);
  });
});

describe.each<XClient>(['old', 'new'])('Word filters on the %s client', (which) => {
  beforeEach(() => setXPage(which));

  it('folds matching posts including followed accounts, and names the entry on the line', async () => {
    await updateWords(() => [w('MRR')]);
    const friend = tweet({ handle: 'alice', following: true, text: 'hit $10k MRR this month' });
    const mutual = tweet({
      handle: 'bob',
      following: undefined,
      followedBy: true,
      text: 'growing mrr!',
    });
    const clean = tweet({ handle: 'carol', text: 'quiet morning walk' });
    document.body.append(menuFor('viewer'), homeTabs('for-you'));
    show(rowOf(friend), rowOf(mutual), rowOf(clean));

    start(words, '/home');
    await settled();

    expect(state(friend)).toBe('@alice · matches “\u2068MRR\u2069” · show');
    expect(state(mutual)).toBe('@bob · matches “\u2068MRR\u2069” · show');
    expect(state(clean)).toBe('');
  });

  it('applies case and inside options and re-checks mounted posts when toggled', async () => {
    await updateWords(() => [w('US', { case: true }), w('coin', { inside: true })]);
    const upper = tweet({ handle: 'alice', text: 'the US market' });
    const lower = tweet({ handle: 'bob', text: 'join us soon' });
    const inside = tweet({ handle: 'carol', text: 'talking about bitcoin and coins' });
    const handleOnly = tweet({ handle: 'dave', text: 'ask @bitcoin_bro about it' });
    document.body.append(menuFor('viewer'), homeTabs('for-you'));
    show(rowOf(upper), rowOf(lower), rowOf(inside), rowOf(handleOnly));

    start(words, '/home');
    await settled();

    expect(state(upper)).toBe('@alice · matches “\u2068US\u2069” · show');
    expect(state(lower)).toBe('');
    expect(state(inside)).toBe('@carol · matches “\u2068coin\u2069” · show');
    expect(state(handleOnly)).toBe('');

    // Turning case off folds "us"; turning inside off releases "bitcoin".
    await updateWords(() => [w('US'), w('coin')]);
    await settled();

    expect(state(upper)).toBe('@alice · matches “\u2068US\u2069” · show');
    expect(state(lower)).toBe('@bob · matches “\u2068US\u2069” · show');
    expect(state(inside)).toBe('');
    expect(state(handleOnly)).toBe('');
  });

  it('never throws into the feature when a pattern fails at match time, and marks it invalid', async () => {
    const matchThrow = '/b((?:a?){10000}){10000}/';
    await updateWords(() => [w(matchThrow), w('later')]);
    const triggersThrow = tweet({ handle: 'alice', text: 'b' });
    const laterMatch = tweet({ handle: 'bob', text: 'see you later' });
    document.body.append(menuFor('viewer'), homeTabs('for-you'));
    show(rowOf(triggersThrow), rowOf(laterMatch));

    expect(() => start(words, '/home')).not.toThrow();
    await settled();

    expect(state(triggersThrow)).toBe('');
    expect(state(laterMatch)).toBe('@bob · matches “\u2068later\u2069” · show');
    expect(getCompiledWords().entries[0]?.error).toBe('Invalid pattern');
    expect(getCompiledWords().entries[0]?.regex).toBeUndefined();
  });

  it('waits until the reader is known so their own posts never fold, log, or judge true', async () => {
    await updateWords(() => [w('MRR')]);
    const mine = tweet({ handle: `Reader${which}`, text: 'my MRR update' });
    const other = tweet({ handle: 'stranger', text: 'their MRR update' });
    document.body.append(homeTabs('for-you'));
    show(rowOf(mine), rowOf(other));

    start(words, '/home');
    await settled();

    // Before X draws its menu, viewer is unknown: nothing folds, nothing logs, judge says false.
    expect(state(mine)).toBe('');
    expect(state(other)).toBe('');
    expect(wouldFold(mine.id)).toBe(false);
    expect(wouldFold(other.id)).toBe(false);
    expect(filtered().some((e) => e.id === mine.id || e.id === other.id)).toBe(false);

    // Once the menu renders, other posts fold and the reader's own stays untouched and unlogged.
    document.body.prepend(menuFor(`Reader${which}`));
    await settled();

    expect(state(mine)).toBe('');
    expect(state(other)).toContain('matches “\u2068MRR\u2069”');
    expect(wouldFold(mine.id)).toBe(false);
    expect(wouldFold(other.id)).toBe(true);
    expect(filtered().some((e) => e.id === mine.id)).toBe(false);
    expect(filtered().some((e) => e.id === other.id)).toBe(true);
  });

  it('matches Home, lists, and status replies, and leaves other routes and sub-pages alone', async () => {
    await updateWords(() => [w('MRR')]);
    const root = tweet({ handle: 'op', text: 'unrelated topic' });
    const post = tweet({ replyToId: root.id, text: 'talking about MRR' });
    document.body.append(menuFor('viewer'), homeTabs('following'));
    show(focusedRow(root), rowOf(post));
    const { go } = start(words, '/home');
    await settled();

    const matchedAt = async (path: string) => {
      go(path);
      await settled();
      return state(post) !== '';
    };

    for (const path of [
      '/home',
      '/i/lists/5',
      '/i/lists/5/',
      pathOf(root),
      `${pathOf(root)}/photo/1`,
    ]) {
      expect(await matchedAt(path), path).toBe(true);
    }
    for (const path of [
      '/search',
      '/alice',
      '/alice/with_replies',
      '/alice/reposts',
      '/i/bookmarks',
      '/notifications',
      '/explore',
      '/i/lists/5/members',
      `${pathOf(root)}/quotes`,
      `${pathOf(root)}/retweets`,
    ]) {
      expect(await matchedAt(path), path).toBe(false);
    }

    if (which === 'new') {
      // Pinned list tab on Home is not filterable on the new client.
      go('/home');
      for (const tab of document.querySelectorAll('[role="tab"]')) {
        tab.setAttribute(
          'aria-selected',
          String(tab.getAttribute('data-pinned-timeline') === '1234'),
        );
      }
      await settled();
      expect(state(post)).toBe('');
    }
  });

  it('on a post page only filters replies linked to the post, sparing author thread, unrelated posts and sub-pages', async () => {
    await updateWords(() => [w('MRR')]);
    const ancestor = tweet({ handle: 'earlier', text: 'ancestor mentions MRR' });
    const root = tweet({ handle: 'op', replyToId: ancestor.id, text: 'root mentions MRR' });
    const authorContinuation = tweet({
      handle: 'op',
      replyToId: root.id,
      text: 'part 2 about MRR',
    });
    const replyToContinuation = tweet({
      handle: 'stranger1',
      replyToId: authorContinuation.id,
      text: 'replying MRR',
    });
    const directReply = tweet({ handle: 'stranger2', replyToId: root.id, text: 'direct MRR' });
    const unrelatedBelow = tweet({ handle: 'discover', text: 'standalone MRR post below' });
    const otherConvParent = tweet({ handle: 'someone', text: 'other thread' });
    const otherConvReply = tweet({
      handle: 'stranger3',
      replyToId: otherConvParent.id,
      text: 'other conversation MRR',
    });
    const mine = tweet({ replyToId: root.id, handle: `Me${which}`, text: 'my MRR post' });
    const dataAd = tweet({ replyToId: root.id, promoted: true, text: 'sponsored MRR' });
    const domAd = tweet({ replyToId: root.id, text: 'promoted MRR' });
    const toRestore = tweet({ replyToId: root.id, text: 'restorable MRR' });

    document.body.prepend(menuFor(`Me${which}`));
    show(
      rowOf(ancestor),
      focusedRow(root),
      rowOf(authorContinuation),
      rowOf(replyToContinuation),
      rowOf(directReply),
      rowOf(unrelatedBelow),
      rowOf(otherConvReply),
      rowOf(mine),
      rowOf(dataAd),
      rowOf(domAd, { ad: which === 'new' }),
      rowOf(toRestore),
    );
    const { go } = start(words, pathOf(root));
    await settled();

    expect(state(ancestor)).toBe('');
    if (which === 'old') expect(state(root)).toBe('');
    expect(state(authorContinuation)).toBe('');
    expect(state(replyToContinuation)).toContain('matches “\u2068MRR\u2069”');
    expect(state(directReply)).toContain('matches “\u2068MRR\u2069”');
    expect(state(unrelatedBelow)).toBe('');
    expect(state(otherConvReply)).toBe('');
    expect(state(mine)).toBe('');
    expect(state(dataAd)).toBe('');
    if (which === 'new') expect(state(domAd)).toBe('');

    expect(wouldFold(authorContinuation.id)).toBe(false);
    expect(wouldFold(unrelatedBelow.id)).toBe(false);
    expect(wouldFold(otherConvReply.id)).toBe(false);
    expect(wouldFold(replyToContinuation.id)).toBe(true);
    expect(wouldFold(directReply.id)).toBe(true);

    restore(toRestore.id);
    await settled();
    expect(state(toRestore)).toBe('');

    // Navigating to the post's quotes page releases replies too.
    go(`${pathOf(root)}/quotes`);
    await settled();
    expect(state(directReply)).toBe('');
    expect(wouldFold(directReply.id)).toBe(false);
  });

  it('matches long posts (note_tweet) and quoted posts, never handles or link cards', async () => {
    await updateWords(() => [w('MRR')]);
    // Extract a real long post whose match appears past the 280-char preview.
    const longId = newId();
    const extracted = extractTweets({
      __typename: 'Tweet',
      rest_id: longId,
      core: {
        user_results: {
          result: { __typename: 'User', rest_id: '77', core: { screen_name: 'writer' } },
        },
      },
      legacy: { full_text: 'x'.repeat(280) },
      note_tweet: {
        note_tweet_results: {
          result: { text: `${'a '.repeat(160)}growing MRR fast` },
        },
      },
    });
    addTweets(extracted);
    const longPost = extracted[0] as TweetMeta;

    const quotedMatch = tweet({ text: 'our MRR is soaring' });
    const quoting = tweet({ text: 'interesting take', quoteOf: quotedMatch.id });
    const quotingMissing = tweet({ text: 'interesting take', quoteOf: '999999999999999999' });
    const byHandle = tweet({ handle: 'MRR_daily', text: 'good morning everyone' });
    const withCard = tweet({
      text: 'read this https://t.co/abc',
      card: { tco: 'https://t.co/abc', url: 'https://mrr.example/post', domain: 'mrr.example' },
    });

    document.body.append(menuFor('viewer'), homeTabs('for-you'));
    show(
      rowOf(longPost),
      rowOf(quoting, { quoting: quotedMatch.id }),
      rowOf(quotingMissing),
      rowOf(byHandle),
      rowOf(withCard),
    );
    start(words, '/home');
    await settled();

    expect(state(longPost)).toBe('@writer · matches “\u2068MRR\u2069” · show');
    expect(state(quoting)).toContain('matches “\u2068MRR\u2069”');
    expect(state(quotingMissing)).toBe('');
    expect(state(byHandle)).toBe('');
    expect(state(withCard)).toBe('');
  });

  it('supports Label, Collapse and Hide, and respects priority between bots and reply-triage', async () => {
    await updateWords(() => [w('MRR')]);
    const root = tweet({ handle: 'op', text: 'topic' });
    const botAndWord = tweet({ replyToId: root.id, text: 'bot talking MRR' });
    const wordAndUnverified = tweet({ replyToId: root.id, text: 'stranger talking MRR' });
    const onlyUnverified = tweet({ replyToId: root.id, text: 'stranger talking cats' });
    await flagBot(botAndWord);

    document.body.prepend(menuFor('viewer'));
    start(bots, pathOf(root), { filtered: 'collapse' });
    // Let bots finish its initial async read of the feed from storage.local.
    await settled();
    start(words, pathOf(root), { filtered: 'collapse' });
    start(replyTriage, pathOf(root), { filtered: 'collapse' });
    show(focusedRow(root), rowOf(botAndWord), rowOf(wordAndUnverified), rowOf(onlyUnverified));
    await settled();

    expect(elOf(botAndWord).dataset.elevenCollapsed).toBe('bots');
    expect(elOf(wordAndUnverified).dataset.elevenCollapsed).toBe('words');
    expect(elOf(onlyUnverified).dataset.elevenCollapsed).toBe('reply-triage');

    // Reset and test Label: bots label yields to words collapse; words label yields to reply-triage collapse.
    for (const stop of stops.splice(0)) stop();
    await settled();
    const verifiedWord = tweet({ replyToId: root.id, blueVerified: true, text: 'verified MRR' });
    start(bots, pathOf(root), { filtered: 'label' });
    start(words, pathOf(root), { filtered: 'collapse' });
    show(focusedRow(root), rowOf(botAndWord));
    await settled();
    expect(elOf(botAndWord).dataset.elevenCollapsed).toBe('words');
    expect(elOf(botAndWord).dataset.elevenLabelled).toBeUndefined();

    for (const stop of stops.splice(0)) stop();
    await settled();
    show(focusedRow(root), rowOf(wordAndUnverified), rowOf(verifiedWord));
    start(words, pathOf(root), { filtered: 'label' });
    start(replyTriage, pathOf(root), { filtered: 'collapse' });
    await settled();

    expect(state(verifiedWord)).toBe('label:matches “\u2068MRR\u2069”');
    expect(elOf(wordAndUnverified).dataset.elevenCollapsed).toBe('reply-triage');
    expect(elOf(wordAndUnverified).dataset.elevenLabelled).toBeUndefined();

    // Hide removes the post.
    for (const stop of stops.splice(0)) stop();
    await settled();
    show(focusedRow(root), rowOf(verifiedWord));
    start(words, pathOf(root), { filtered: 'hide' });
    await settled();
    expect(state(verifiedWord)).toBe('hidden');
  });

  it('registers a judge for Markdown replies (including unmounted), and skips it on Label', async () => {
    await updateWords(() => [w('MRR')]);
    const root = tweet({ handle: 'op', text: 'topic' });
    const matched = tweet({ replyToId: root.id, text: 'MRR growth' });
    const answer = tweet({ replyToId: matched.id, text: 'nice!' });
    const unmounted = tweet({ replyToId: root.id, text: 'unmounted MRR' });
    const clean = tweet({ replyToId: root.id, text: 'plain reply' });

    document.body.prepend(menuFor('viewer'));
    show(focusedRow(root), rowOf(matched), rowOf(answer), rowOf(clean));
    const running = start(words, pathOf(root), { filtered: 'collapse' });
    await settled();

    expect(wouldFold(matched.id)).toBe(true);
    expect(wouldFold(unmounted.id)).toBe(true);
    expect(wouldFold(clean.id)).toBe(false);
    expect(wouldFold(root.id)).toBe(false);
    expect(skippedReplies([[matched.id, answer.id], [unmounted.id], [clean.id]], root.id)).toEqual([
      matched.id,
      answer.id,
      unmounted.id,
    ]);

    running.stop();
    expect(wouldFold(matched.id)).toBe(false);
    expect(wouldFold(unmounted.id)).toBe(false);

    // Label does not register a judge so Markdown keeps labelled replies.
    start(words, pathOf(root), { filtered: 'label' });
    await settled();
    expect(wouldFold(matched.id)).toBe(false);
    expect(wouldFold(unmounted.id)).toBe(false);
  });

  it('judges each post once per list version and re-checks when the list changes', async () => {
    await updateWords(() => [w('MRR')]);
    const post = tweet({ text: 'growing MRR' });
    document.body.append(menuFor('viewer'), homeTabs('for-you'));
    show(rowOf(post));

    const regex = getCompiledWords().entries[0]?.regex as RegExp;
    const spy = vi.spyOn(regex, 'test');
    const { data } = start(words, '/home');
    await settled();
    expect(spy).toHaveBeenCalledTimes(1);
    expect(state(post)).toContain('MRR');

    // Repeated data updates and remounts reuse the cached verdict without running regexes again.
    data();
    data();
    show(rowOf(post));
    await settled();
    expect(spy).toHaveBeenCalledTimes(1);

    // Changing the word list compiles a fresh regex, invalidates the cache, and releases posts.
    await updateWords(() => [w('crypto')]);
    const nextRegex = getCompiledWords().entries[0]?.regex as RegExp;
    const nextSpy = vi.spyOn(nextRegex, 'test');
    await settled();
    expect(state(post)).toBe('');
    // Still cached for the new version on subsequent checks.
    const callsAfterChange = nextSpy.mock.calls.length;
    data();
    show(rowOf(post));
    await settled();
    expect(nextSpy).toHaveBeenCalledTimes(callsAfterChange);
    spy.mockRestore();
    nextSpy.mockRestore();
  });

  it('stays idle with an empty list and releases once when cleared', async () => {
    await updateWords(() => []);
    const post = tweet({ text: 'growing MRR' });
    document.body.append(menuFor('viewer'), homeTabs('for-you'));
    show(rowOf(post));

    const { data, go } = start(words, '/home');
    const qsa = vi.spyOn(document, 'querySelectorAll');
    const ownQueries = () =>
      qsa.mock.calls
        .map(([selector]) => String(selector))
        .filter((s) => s === xPage().post || s.includes('words'));

    data();
    go('/i/lists/5');
    go('/home');
    show(rowOf(post));
    await settled();
    // While idle, data/route/mount callbacks return immediately without scanning or calling releaseAll().
    expect(ownQueries()).toEqual([]);
    expect(state(post)).toBe('');

    // Adding a word activates matching and folds the post.
    await updateWords(() => [w('MRR')]);
    await settled();
    expect(state(post)).toContain('MRR');

    // Clearing the list calls releaseAll('words') once and returns to idle.
    qsa.mockClear();
    await updateWords(() => []);
    await settled();
    expect(state(post)).toBe('');
    expect(ownQueries().filter((s) => s.includes('words'))).toHaveLength(1);

    qsa.mockClear();
    data();
    go('/i/lists/5');
    show(rowOf(post));
    await settled();
    expect(ownQueries()).toEqual([]);
    qsa.mockRestore();
  });

  it('keeps priority over reply-triage when starting empty and after clearing and refilling', async () => {
    await updateWords(() => []);
    const root = tweet({ handle: 'op', text: 'topic' });
    document.body.prepend(menuFor('viewer'));
    show(focusedRow(root));

    // Start in registry order with an empty word list (Hide) ahead of reply-triage (Collapse).
    start(words, pathOf(root), { filtered: 'hide' });
    start(replyTriage, pathOf(root), { filtered: 'collapse' });
    await settled();

    // Reader adds a word, then a matching unverified reply mounts (both appended and with focusedPost):
    // words must win and hide it rather than reply-triage collapsing it.
    await updateWords(() => [w('MRR')]);
    const first = tweet({ replyToId: root.id, text: 'stranger talking MRR' });
    list.append(rowOf(first));
    await settled();
    expect(elOf(first).dataset.elevenHidden).toBe('words');
    expect(elOf(first).dataset.elevenCollapsed).toBeUndefined();

    // Clearing and refilling the list must still keep words ahead of reply-triage, including when
    // the focused post and reply mount in the same batch.
    await updateWords(() => []);
    await settled();
    await updateWords(() => [w('MRR')]);
    const second = tweet({ replyToId: root.id, text: 'another MRR reply' });
    show(focusedRow(root), rowOf(second));
    await settled();
    expect(elOf(second).dataset.elevenHidden).toBe('words');
    expect(elOf(second).dataset.elevenCollapsed).toBeUndefined();
  });
});

describe('Word filters editor and Filters page status', () => {
  it('uses plain wording with no pattern/regex jargon, shows empty state, prepends new entries, handles options and patterns, and enforces the 200 limit', async () => {
    await updateWords(() => []);
    const mount = () => {
      const el = wordFilters();
      document.body.replaceChildren(el);
      return el;
    };

    // Plain wording on the feature and editor: no visible "pattern" or "regex".
    expect(words.description.toLowerCase()).not.toMatch(/pattern|regex/);
    expect(words.keywords).toContain('regex');

    let el = mount();
    const form = el.querySelector('form') as HTMLFormElement;
    const input = el.querySelector<HTMLInputElement>('.word-input') as HTMLInputElement;
    expect(el.querySelector('.lbl')?.textContent).toBe('Words and phrases');
    expect(el.querySelector('.desc')?.textContent).toBe(
      'Each one matches whole words, in capitals or not. The list stays on this device.',
    );
    expect(input.placeholder).toBe('Add a word or phrase');
    expect(el.textContent?.toLowerCase()).not.toMatch(/pattern|regex/);
    expect(el.querySelector('.word-table')).toBeNull();
    expect(el.querySelector('.none')?.textContent).toBe('No words yet.');

    // Blank submission does nothing.
    input.value = '   ';
    form.dispatchEvent(new Event('submit', { cancelable: true }));
    expect(getWords()).toEqual([]);

    // Adding a plain word, a valid pattern, an invalid pattern, and an empty-matching pattern:
    // each new entry lands at the top (newest first).
    input.value = 'MRR';
    form.dispatchEvent(new Event('submit', { cancelable: true }));
    expect(input.value).toBe('');
    input.value = '/airdrop/i';
    form.dispatchEvent(new Event('submit', { cancelable: true }));
    input.value = '/[unclosed/i';
    form.dispatchEvent(new Event('submit', { cancelable: true }));
    input.value = '/x*/';
    form.dispatchEvent(new Event('submit', { cancelable: true }));
    expect(getWords()).toEqual([w('/x*/'), w('/[unclosed/i'), w('/airdrop/i'), w('MRR')]);

    el = mount();
    expect(el.querySelector('.none')).toBeNull();
    // Real table semantics: native <table> with exposed <th scope="col"> and <th scope="row">.
    const table = el.querySelector('table.word-table') as HTMLTableElement;
    expect(table).not.toBeNull();
    expect(table.getAttribute('aria-label')).toBe('Words and phrases');
    const thead = table.querySelector('thead') as HTMLTableSectionElement;
    expect(thead.getAttribute('aria-hidden')).toBeNull();
    expect(thead.querySelector('tr')?.getAttribute('aria-hidden')).toBeNull();
    const colHeaders = [...thead.querySelectorAll('th[scope="col"]')];
    expect(colHeaders.map((n) => n.textContent)).toEqual([
      'Word or phrase',
      'Match capitals',
      'Inside longer words',
      'Remove',
    ]);
    const heads = [...table.querySelectorAll('.word-head .th')].map((n) => n.textContent);
    expect(heads).toEqual(['Match capitals', 'Inside longer words']);

    const rows = [...table.querySelectorAll<HTMLTableRowElement>('tbody tr.word')];
    expect(rows).toHaveLength(4);
    expect(rows.map((r) => r.querySelector('th[scope="row"] .word-text')?.textContent)).toEqual([
      '/x*/',
      '/[unclosed/i',
      '/airdrop/i',
      'MRR',
    ]);

    // Pattern rows (valid and invalid) have both checkboxes empty and disabled.
    for (const [idx, expectedError] of [
      [0, 'Matches everything'],
      [1, 'Invalid pattern'],
      [2, null],
    ] as const) {
      const r = rows[idx]!;
      expect(r.classList.contains('invalid')).toBe(expectedError !== null);
      expect(r.querySelector('.word-invalid')?.textContent ?? null).toBe(expectedError);
      const boxes = [...r.querySelectorAll<HTMLInputElement>('td input[type="checkbox"]')];
      expect(boxes).toHaveLength(2);
      for (const box of boxes) {
        expect(box.checked).toBe(false);
        expect(box.disabled).toBe(true);
      }
    }

    // Plain row has enabled checkboxes that save immediately when toggled.
    const plainBoxes = [
      ...rows[3]!.querySelectorAll<HTMLInputElement>('td input[type="checkbox"]'),
    ];
    expect(plainBoxes).toHaveLength(2);
    expect(plainBoxes[0]?.disabled).toBe(false);
    expect(plainBoxes[0]?.checked).toBe(false);
    expect(plainBoxes[0]?.getAttribute('aria-label')).toBe('MRR: Match capitals');
    expect(plainBoxes[1]?.disabled).toBe(false);
    expect(plainBoxes[1]?.checked).toBe(false);
    expect(plainBoxes[1]?.getAttribute('aria-label')).toBe('MRR: Inside longer words');

    plainBoxes[0]!.checked = true;
    plainBoxes[0]!.dispatchEvent(new Event('change'));
    expect(getWords()[3]).toEqual({ text: 'MRR', case: true });

    plainBoxes[1]!.checked = true;
    plainBoxes[1]!.dispatchEvent(new Event('change'));
    expect(getWords()[3]).toEqual({ text: 'MRR', case: true, inside: true });

    plainBoxes[0]!.checked = false;
    plainBoxes[0]!.dispatchEvent(new Event('change'));
    expect(getWords()[3]).toEqual({ text: 'MRR', inside: true });

    // Remove by text even if another tab already removed an earlier entry in storage.
    await updateWords(() => [w('alpha'), w('beta'), w('gamma')]);
    el = mount();
    await chrome.storage.local.set({ words: [w('beta'), w('gamma')] });
    el.querySelector<HTMLButtonElement>('[data-key="words|remove|beta"]')?.click();
    await settled();
    expect(getWords()).toEqual([w('gamma')]);

    // At the 200-entry limit, input and Add button are disabled.
    await updateWords(() => Array.from({ length: MAX_WORDS }, (_, i) => w(`word${i}`)));
    el = mount();
    expect(el.querySelector<HTMLInputElement>('.word-input')?.disabled).toBe(true);
    expect(el.querySelector<HTMLButtonElement>('button[type="submit"]')?.disabled).toBe(true);
    expect(el.textContent).toContain(`Limit of ${MAX_WORDS}`);
  });

  it('highlights the existing row on duplicate submit, keeps draft and focus across add, tick, remove, external edits and search', async () => {
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe() {}
        disconnect() {}
      },
    );
    vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {} }));
    const scrolled: HTMLElement[] = [];
    Element.prototype.scrollIntoView = function () {
      scrolled.push(this as HTMLElement);
    };
    await updateWords(() => [w('alpha'), w('beta'), w('gamma')]);
    const { openSettings, toggleSettings } = await import('../src/ui/settings/view.ts');
    const { updateSettings } = await import('../src/content/engine.ts');
    try {
      openSettings({ focus: 'filters' });
      const shadow = document.getElementById('eleven-settings-host')?.shadowRoot as ShadowRoot;
      const focusedKey = () => (shadow.activeElement as HTMLElement | null)?.dataset.key;

      // Type a draft, then trigger an unrelated settings redraw (like async filter counts).
      const input = shadow.querySelector<HTMLInputElement>('[data-key="words|new"]')!;
      input.focus();
      input.value = 'airdr';
      input.dispatchEvent(new Event('input'));
      updateSettings((s) => ({ ...s }));
      const redrawnInput = shadow.querySelector<HTMLInputElement>('[data-key="words|new"]')!;
      expect(redrawnInput.value).toBe('airdr');
      expect(focusedKey()).toBe('words|new');

      // Submitting with the Add button clears the draft, prepends at the top, and keeps focus on the input.
      const addBtn = shadow.querySelector<HTMLButtonElement>('[data-key="words|add"]')!;
      addBtn.focus();
      addBtn.click();
      expect(getWords()).toEqual([w('airdr'), w('alpha'), w('beta'), w('gamma')]);
      expect(shadow.querySelector<HTMLInputElement>('[data-key="words|new"]')?.value).toBe('');
      expect(focusedKey()).toBe('words|new');

      // Submitting a duplicate (even with spaces) adds nothing, flashes and scrolls the existing row,
      // and keeps focus on the add field.
      scrolled.length = 0;
      const dupInput = shadow.querySelector<HTMLInputElement>('[data-key="words|new"]')!;
      dupInput.value = '  beta  ';
      shadow
        .querySelector<HTMLFormElement>('.word-add')
        ?.dispatchEvent(new Event('submit', { cancelable: true }));
      expect(getWords()).toEqual([w('airdr'), w('alpha'), w('beta'), w('gamma')]);
      expect(dupInput.value).toBe('');
      const betaRow = shadow.querySelector<HTMLElement>('.word[data-word="beta"]')!;
      expect(betaRow.classList.contains('flash')).toBe(true);
      expect(scrolled).toContain(betaRow);
      expect(focusedKey()).toBe('words|new');

      // Ticking Match capitals or Inside longer words saves at once and keeps focus on that checkbox.
      const caseBox = shadow.querySelector<HTMLInputElement>('[data-key="words|case|alpha"]')!;
      caseBox.focus();
      caseBox.checked = true;
      caseBox.dispatchEvent(new Event('change'));
      expect(getWords()[1]).toEqual({ text: 'alpha', case: true });
      expect(focusedKey()).toBe('words|case|alpha');
      expect(shadow.querySelector<HTMLInputElement>('[data-key="words|case|alpha"]')?.checked).toBe(
        true,
      );

      const insideBox = shadow.querySelector<HTMLInputElement>('[data-key="words|inside|alpha"]')!;
      insideBox.focus();
      insideBox.checked = true;
      insideBox.dispatchEvent(new Event('change'));
      expect(getWords()[1]).toEqual({ text: 'alpha', case: true, inside: true });
      expect(focusedKey()).toBe('words|inside|alpha');
      expect(
        shadow.querySelector<HTMLInputElement>('[data-key="words|inside|alpha"]')?.checked,
      ).toBe(true);

      // An external edit (e.g. another tab prepending a word) keeps focus on the SAME entry's control.
      const betaCase = shadow.querySelector<HTMLInputElement>('[data-key="words|case|beta"]')!;
      betaCase.focus();
      await updateWords((list) => [w('external'), ...list]);
      expect(focusedKey()).toBe('words|case|beta');

      // Special characters in entry text still match cleanly via CSS.escape across redraws.
      await updateWords((list) => [w('a "b" [c]'), ...list]);
      const specialBox = shadow.querySelector<HTMLInputElement>(
        `[data-key="${CSS.escape('words|case|a "b" [c]')}"]`,
      )!;
      specialBox.focus();
      await updateWords((list) => [w('another'), ...list]);
      expect(focusedKey()).toBe('words|case|a "b" [c]');

      // If another tab deletes the focused entry, focus moves sensibly to the add input
      // (never onto another entry's control or outside the settings).
      await updateWords((list) => list.filter((item) => item.text !== 'a "b" [c]'));
      expect(focusedKey()).toBe('words|new');

      // If the list stays at 200 (add input disabled) and another tab replaces the focused entry,
      // focus falls back to the settings frame rather than another entry's control or body.
      await updateWords(() => Array.from({ length: MAX_WORDS }, (_, i) => w(`item${i}`)));
      const item5Case = shadow.querySelector<HTMLInputElement>('[data-key="words|case|item5"]')!;
      item5Case.focus();
      await updateWords((list) => [
        w('replacement'),
        ...list.filter((item) => item.text !== 'item5'),
      ]);
      expect(shadow.activeElement).toBe(shadow.querySelector('.frame'));

      // Put the list back to [airdr, alpha, beta, gamma] for removal neighbor checks.
      await updateWords(() => [w('airdr'), w('alpha'), w('beta'), w('gamma')]);

      // Removing a middle row focuses the next neighbor explicitly (beta).
      shadow.querySelector<HTMLButtonElement>('[data-key="words|remove|alpha"]')?.click();
      expect(getWords()).toEqual([w('airdr'), w('beta'), w('gamma')]);
      expect(focusedKey()).toBe('words|remove|beta');

      // Removing the last row focuses the previous neighbor explicitly (beta).
      shadow.querySelector<HTMLButtonElement>('[data-key="words|remove|gamma"]')?.click();
      expect(getWords()).toEqual([w('airdr'), w('beta')]);
      expect(focusedKey()).toBe('words|remove|beta');

      // Removing down to empty puts focus on the input field and shows "No words yet.".
      shadow.querySelector<HTMLButtonElement>('[data-key="words|remove|beta"]')?.click();
      expect(focusedKey()).toBe('words|remove|airdr');
      shadow.querySelector<HTMLButtonElement>('[data-key="words|remove|airdr"]')?.click();
      expect(getWords()).toEqual([]);
      expect(focusedKey()).toBe('words|new');
      expect(shadow.querySelector('.none')?.textContent).toBe('No words yet.');

      // Reaching the 200-entry limit disables the input and moves focus to the new entry's remove button.
      await updateWords(() => Array.from({ length: MAX_WORDS - 1 }, (_, i) => w(`word${i}`)));
      const almostInput = shadow.querySelector<HTMLInputElement>('[data-key="words|new"]')!;
      almostInput.focus();
      almostInput.value = 'lastone';
      shadow
        .querySelector<HTMLFormElement>('.word-add')
        ?.dispatchEvent(new Event('submit', { cancelable: true }));
      expect(getWords()[0]).toEqual(w('lastone'));
      expect(focusedKey()).toBe('words|remove|lastone');
      await updateWords(() => []);

      // Searching "regex" in settings still finds Word filters and Words and phrases.
      const search = shadow.querySelector<HTMLInputElement>('.search')!;
      search.value = 'regex';
      search.dispatchEvent(new Event('input'));
      const foundLabels = [...shadow.querySelectorAll('.detail .lbl')].map(
        (n) => n.firstChild?.textContent,
      );
      expect(foundLabels).toContain('Word filters');
      expect(foundLabels).toContain('Words and phrases');
      search.value = '';
      search.dispatchEvent(new Event('input'));

      // Closing and reopening clears an unsubmitted draft.
      const typeDraft = (text: string) => {
        const root = document.getElementById('eleven-settings-host')?.shadowRoot as ShadowRoot;
        const field = root.querySelector<HTMLInputElement>('[data-key="words|new"]')!;
        field.value = text;
        field.dispatchEvent(new Event('input'));
      };
      const draftValue = () =>
        document
          .getElementById('eleven-settings-host')
          ?.shadowRoot?.querySelector<HTMLInputElement>('[data-key="words|new"]')?.value;

      typeDraft('leftover');
      toggleSettings();
      openSettings({ focus: 'filters' });
      expect(draftValue()).toBe('');

      // Import clears an unsubmitted draft.
      typeDraft('before-import');
      const root2 = document.getElementById('eleven-settings-host')?.shadowRoot as ShadowRoot;
      root2.querySelector<HTMLButtonElement>('[data-key="page|eleven"]')?.click();
      const file = root2.querySelector<HTMLInputElement>('input[type="file"]');
      Object.defineProperty(file, 'files', {
        value: [
          { text: async () => JSON.stringify({ app: 'eleven', settings: {}, words: ['ok'] }) },
        ],
      });
      file?.dispatchEvent(new Event('change'));
      await settled();
      root2.querySelector<HTMLButtonElement>('[data-key="page|filters"]')?.click();
      expect(draftValue()).toBe('');

      // Reset clears an unsubmitted draft.
      typeDraft('before-reset');
      root2.querySelector<HTMLButtonElement>('[data-key="page|eleven"]')?.click();
      root2.querySelector<HTMLButtonElement>('[data-key="reset"]')?.click();
      root2.querySelector<HTMLButtonElement>('[data-key="reset"]')?.click();
      root2.querySelector<HTMLButtonElement>('[data-key="page|filters"]')?.click();
      expect(draftValue()).toBe('');
    } finally {
      if (document.getElementById('eleven-settings-host')) toggleSettings();
      vi.unstubAllGlobals();
    }
  });

  it('includes words in the Filters page status only when active entries exist', () => {
    const filtersPage = pages.find((p) => p.id === 'filters');
    const settings = resolve({}, features);
    expect(filtersPage?.status(settings, { rules: 0, menus: {}, words: 0, version: '1.0.0' })).toBe(
      'Bots, reply triage',
    );
    expect(filtersPage?.status(settings, { rules: 0, menus: {}, words: 2, version: '1.0.0' })).toBe(
      'Bots, words, reply triage',
    );
  });

  it('re-sends page config pacing when words are added or removed, and Reset clears them', async () => {
    const configs: { pace: string[] }[] = [];
    const onConfig = (event: Event) => {
      configs.push(JSON.parse((event as CustomEvent<string>).detail));
    };
    document.addEventListener('eleven:config', onConfig);
    try {
      const { boot } = await import('../src/content/engine.ts');
      await chrome.storage.sync.set({
        settings: {
          features: {
            bots: { on: false },
            'reply-triage': { on: false },
            reposts: { on: false },
            'stray-replies': { on: false },
          },
        },
      });
      await boot();
      expect(configs.at(-1)?.pace).toEqual([]);

      updateWords(() => [w('MRR')]);
      expect(configs.at(-1)?.pace).toEqual(['timeline', 'replies']);

      updateWords(() => []);
      expect(configs.at(-1)?.pace).toEqual([]);
    } finally {
      document.removeEventListener('eleven:config', onConfig);
      (chrome.storage.sync as unknown as { clear(): void }).clear();
    }
  });

  it('imports both new objects and legacy strings and resets word filters from the Eleven settings view', async () => {
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe() {}
        disconnect() {}
      },
    );
    vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {} }));
    Element.prototype.scrollIntoView = () => {};
    const { openSettings, toggleSettings } = await import('../src/ui/settings/view.ts');
    try {
      openSettings({ focus: 'eleven' });
      const shadow = document.getElementById('eleven-settings-host')?.shadowRoot as ShadowRoot;
      const file = shadow.querySelector<HTMLInputElement>('input[type="file"]');
      const text = JSON.stringify({
        app: 'eleven',
        settings: {},
        words: ['MRR', { text: 'US', case: true }, { text: 'coin', inside: true }, '/airdrop/i'],
      });
      Object.defineProperty(file, 'files', { value: [{ text: async () => text }] });
      file?.dispatchEvent(new Event('change'));
      await settled();
      expect(getWords()).toEqual([
        w('MRR'),
        w('US', { case: true }),
        w('coin', { inside: true }),
        w('/airdrop/i'),
      ]);

      // Clicking Reset twice clears word filters too.
      shadow.querySelector<HTMLButtonElement>('[data-key="reset"]')?.click();
      shadow.querySelector<HTMLButtonElement>('[data-key="reset"]')?.click();
      expect(getWords()).toEqual([]);
    } finally {
      if (document.getElementById('eleven-settings-host')) toggleSettings();
      vi.unstubAllGlobals();
    }
  });
});
