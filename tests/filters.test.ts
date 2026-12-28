import { beforeEach, describe, expect, it, vi } from 'vitest';
import { wouldFold } from '../src/core/collapse.ts';
import { h } from '../src/core/dom.ts';
import type { Feature, FeatureContext, OptionSchema, OptionValue } from '../src/core/feature.ts';
import { LISTS_KEY } from '../src/core/lists.ts';
import { updatePeople, withPersonRule } from '../src/core/people.ts';
import type { Route } from '../src/core/route.ts';
import { addEntries, addTweets, type TweetMeta } from '../src/core/tweets.ts';
import bots from '../src/features/bots/index.ts';
import replyTriage from '../src/features/reply-triage/index.ts';
import reposts from '../src/features/reposts/index.ts';
import strayReplies from '../src/features/stray-replies/index.ts';
import why from '../src/features/why/index.ts';

// What the filters do with posts X said little about: each feature run over a page of its own.

/** Posts are remembered across tests, so each test gets its own ids, all minted today. */
let next = BigInt(Date.now() - 1288834974657) << 22n;
const newId = () => {
  next += 1n << 40n; // About four minutes apart: nobody replies inhumanly fast by accident.
  return String(next);
};
const settled = () => new Promise((resolve) => setTimeout(resolve));

/** An ordinary stranger with no check; a fact set to undefined is one X left out. */
const post = (facts: Partial<TweetMeta> = {}): TweetMeta => {
  const id = facts.id ?? newId();
  return {
    id,
    authorId: `9${id}`,
    handle: `user${id}`,
    blueVerified: false,
    orgVerified: false,
    following: false,
    followedBy: false,
    text: 'a post',
    ...facts,
  };
};

const cellFor = ({ id, handle }: TweetMeta) =>
  h(
    'div',
    { 'data-testid': 'cellInnerDiv' },
    h(
      'article',
      { 'data-testid': 'tweet' },
      h('a', { href: `/${handle}/status/${id}` }, h('time')),
    ),
  );

let stop = () => {};

/** Runs a feature over a page showing `posts`, and returns what it did to each one's cell. */
async function run<O extends OptionSchema>(
  feature: Feature<O>,
  route: Route,
  posts: TweetMeta[],
  options: Record<string, OptionValue> = {},
): Promise<DOMStringMap[]> {
  stop();
  addTweets(posts);
  const cells = posts.map(cellFor);
  const page = document.querySelector('main') ?? document.body;
  page.replaceChildren(...cells);
  document.documentElement.dataset.elevenRoute = route.name;

  const abort = new AbortController();
  const defaults = Object.entries(feature.options ?? {}).map(([key, o]) => [key, o.default]);
  const cleanup = feature.run?.({
    options: { ...Object.fromEntries(defaults), ...options },
    signal: abort.signal,
    watch: (selector, callback) => {
      for (const el of document.querySelectorAll<HTMLElement>(selector)) callback(el);
    },
    onRoute: (callback) => callback(route),
    onData: () => {},
  } as FeatureContext<O>);
  stop = () => {
    abort.abort();
    cleanup?.();
  };
  await settled();
  return cells.map((cell) => cell.dataset);
}

const home: Route = { name: 'home', path: '/home' };
/** Collapsed by the feature itself, or hidden by it. */
const folded = (data: DOMStringMap | undefined) =>
  data?.elevenCollapsed !== undefined || data?.elevenHidden !== undefined;

// The bot filter asks the background for its list.
Object.assign(chrome.runtime, { sendMessage: vi.fn(async () => {}) });

beforeEach(() => {
  stop();
  stop = () => {};
  document.body.replaceChildren();
});

describe('Reply triage', () => {
  /** Runs it over a post with one reply, and returns the reply's cell. */
  const triage = async (facts: Partial<TweetMeta>, options: Record<string, OptionValue> = {}) => {
    const root = post();
    const reply = post({ replyToId: root.id, ...facts });
    const path = `/${root.handle}/status/${root.id}`;
    const route: Route = { name: 'status', path, user: root.handle, id: root.id };
    return (await run(replyTriage, route, [root, reply], options))[1];
  };

  it('folds an account X said has no check', async () => {
    expect((await triage({}))?.elevenLabel).toMatch(/ · unverified · show$/);
  });

  it.each([
    ['nothing about checks', { blueVerified: undefined, orgVerified: undefined }],
    ['nothing about the blue one', { blueVerified: undefined }],
    ['nothing about the gold and grey ones', { orgVerified: undefined }],
  ])('leaves a reply alone when X said %s', async (_, facts) => {
    expect(folded(await triage(facts))).toBe(false);
  });

  const young = Date.now() - 5 * 24 * 60 * 60 * 1000;
  const rules: [string, Partial<TweetMeta>, Record<string, OptionValue>][] = [
    ['unverified', {}, {}],
    ['5 days old', { blueVerified: true, authorCreatedAt: young }, {}],
    ['follows 5,000', { authorFollowing: 5000, authorFollowers: 3 }, { ratio: true }],
    ['asked @bot', { mentions: ['2085838061347217408'] }, { bot: true }],
  ];
  it.each(rules)('“%s” needs both follows known', async (reason, facts, options) => {
    expect((await triage(facts, options))?.elevenLabel).toContain(reason);
    for (const unknown of [{ following: undefined }, { followedBy: undefined }]) {
      const data = await triage({ ...facts, ...unknown }, options);
      expect(folded(data)).toBe(false);
      // Not claimed as someone they follow either.
      expect(data?.elevenHighlight).toBeUndefined();
    }
  });

  it('highlights on one known follow, whatever else is missing', async () => {
    const data = await triage({ following: undefined, followedBy: true });
    expect(data?.elevenHighlight).toBe('');
  });

  it('folds @bot’s answers whoever follows it, known or not', async () => {
    const answer = { authorId: '2085838061347217408', replyToUserId: '1' };
    for (const following of [true, false, undefined]) {
      const data = await triage({ ...answer, following }, { bot: true });
      expect(data?.elevenLabel).toContain('answered a request');
    }
  });

  it('leaves an ad alone, one from someone the reader follows too', async () => {
    expect(folded(await triage({ promoted: true }))).toBe(false);
    expect((await triage({ promoted: true, following: true }))?.elevenHighlight).toBeUndefined();
  });

  it('needs both counts for “Mass followers”', async () => {
    const facts = { blueVerified: true, authorFollowing: 5000 };
    expect(folded(await triage(facts, { ratio: true }))).toBe(false);
  });

  it('registers a judge that agrees with check, including for unmounted replies, and unregisters on stop', async () => {
    const root = post();
    const unverified = post({ replyToId: root.id });
    const verified = post({ replyToId: root.id, blueVerified: true });
    const ad = post({ replyToId: root.id, promoted: true });
    const unmounted = post({ replyToId: root.id });
    const ancestor = post();
    const route: Route = {
      name: 'status',
      path: `/${root.handle}/status/${root.id}`,
      user: root.handle,
      id: root.id,
    };

    // Only mount root, unverified, verified, ad; keep unmounted and ancestor data-only.
    addTweets([unmounted, ancestor]);
    const mounted = [root, unverified, verified, ad];
    const datasets = await run(replyTriage, route, mounted);

    mounted.forEach((p, i) => {
      expect(wouldFold(p.id)).toBe(folded(datasets[i]));
    });
    expect(wouldFold(unverified.id)).toBe(true);
    expect(wouldFold(verified.id)).toBe(false);
    expect(wouldFold(ad.id)).toBe(false);
    expect(wouldFold(root.id)).toBe(false);
    expect(wouldFold(unmounted.id)).toBe(true);
    expect(wouldFold(ancestor.id)).toBe(false);

    stop();
    expect(wouldFold(unverified.id)).toBe(false);
    expect(wouldFold(unmounted.id)).toBe(false);
  });

  it('labels every reason with standalone wording when set to Label, keeps highlights, and skips pacing and judges', async () => {
    const root = post();
    const idAt = (ms: number) => String(BigInt(ms - 1288834974657) << 22n);
    const fastRoot = post({ id: idAt(Date.parse('2026-11-10T12:00:00Z')) });
    const fastReplyPost = post({
      id: idAt(Date.parse('2026-11-10T12:00:02Z')),
      replyToId: fastRoot.id,
      blueVerified: true,
      text: 'This is a long reply written far too quickly to be typed by hand.',
    });
    const unverified = post({ replyToId: root.id });
    const friend = post({ replyToId: root.id, following: true });
    const fresh = post({ replyToId: root.id, blueVerified: true, authorCreatedAt: young });
    const ratio = post({
      replyToId: root.id,
      blueVerified: true,
      authorFollowing: 5000,
      authorFollowers: 3,
    });
    const botReq = post({
      replyToId: root.id,
      blueVerified: true,
      mentions: ['2085838061347217408'],
    });
    const botAns = post({
      replyToId: root.id,
      authorId: '2085838061347217408',
      replyToUserId: root.authorId,
      blueVerified: true,
    });
    const unmounted = post({ replyToId: root.id });
    addTweets([unmounted]);
    const route: Route = {
      name: 'status',
      path: `/${root.handle}/status/${root.id}`,
      user: root.handle,
      id: root.id,
    };

    const datasets = await run(
      replyTriage,
      route,
      [root, unverified, friend, fresh, ratio, botReq, botAns],
      { filtered: 'label', ratio: true, bot: true },
    );
    expect(datasets.map(folded)).toEqual([false, false, false, false, false, false, false]);
    expect(datasets[1]?.elevenLabelled).toBe('reply-triage');
    expect(datasets[1]?.elevenLabel).toBe('unverified account');
    expect(datasets[2]?.elevenHighlight).toBe('');
    expect(datasets[2]?.elevenLabelled).toBeUndefined();
    expect(datasets[3]?.elevenLabel).toBe('account is 5 days old');
    expect(datasets[4]?.elevenLabel).toBe('account follows 5,000, 3 followers');
    expect(datasets[5]?.elevenLabel).toBe('@bot request');
    expect(datasets[6]?.elevenLabel).toBe('answer to a @bot request');
    expect(wouldFold(unverified.id)).toBe(false);
    expect(wouldFold(fresh.id)).toBe(false);
    expect(wouldFold(unmounted.id)).toBe(false);

    const fastRoute: Route = {
      name: 'status',
      path: `/${fastRoot.handle}/status/${fastRoot.id}`,
      user: fastRoot.handle,
      id: fastRoot.id,
    };
    const fastDatasets = await run(replyTriage, fastRoute, [fastRoot, fastReplyPost], {
      filtered: 'label',
    });
    expect(fastDatasets[1]?.elevenLabel).toBe('fast reply · 2s');
    // Collapsed lines keep their original fragment wording after @handle.
    const collapsedFast = await run(replyTriage, fastRoute, [fastRoot, fastReplyPost], {
      filtered: 'collapse',
    });
    expect(collapsedFast[1]?.elevenLabel).toBe(`@${fastReplyPost.handle} · replied in 2s · show`);

    const defaults = Object.fromEntries(
      Object.entries(replyTriage.options ?? {}).map(([key, o]) => [key, o.default]),
    );
    expect(
      replyTriage.page?.({ ...defaults, filtered: 'label', followView: false } as never)?.pace,
    ).toEqual([]);
    // The "People you follow" view can hide replies, so it paces replies even on Label or with all
    // filters switched off.
    expect(replyTriage.page?.({ ...defaults, filtered: 'label' } as never)?.pace).toEqual([
      'replies',
    ]);
    expect(
      replyTriage.page?.({
        ...defaults,
        unverified: false,
        newAccounts: 'off',
        fast: false,
        ratio: false,
        bot: false,
        followView: true,
      } as never)?.pace,
    ).toEqual(['replies']);
    expect(
      replyTriage.page?.({
        ...defaults,
        unverified: false,
        newAccounts: 'off',
        fast: false,
        ratio: false,
        bot: false,
        followView: false,
      } as never)?.pace,
    ).toEqual([]);
    expect(replyTriage.page?.({ ...defaults, filtered: 'collapse' } as never)?.pace).toEqual([
      'replies',
    ]);
    expect(replyTriage.page?.({ ...defaults, filtered: 'hide' } as never)?.pace).toEqual([
      'replies',
    ]);
  });
});

describe('Bots and AI slop', () => {
  const flagged = async (facts: Partial<TweetMeta>) => {
    const tweet = post(facts);
    const list = {
      source: 'https://example.com',
      reason: 'spam',
      strict: tweet.authorId,
      rest: '',
    };
    await chrome.storage.local.set({ [LISTS_KEY]: { version: 1, updated: 'now', lists: [list] } });
    return (await run(bots, home, [tweet]))[0];
  };

  it('spares a flagged account the reader follows, or may follow', async () => {
    expect(folded(await flagged({}))).toBe(true);
    expect(folded(await flagged({ following: true }))).toBe(false);
    expect(folded(await flagged({ following: undefined }))).toBe(false);
  });

  it('leaves an ad alone', async () => {
    expect(folded(await flagged({ promoted: true }))).toBe(false);
  });

  it('registers a judge that agrees with check, including for unmounted posts, and unregisters on stop', async () => {
    const root = post();
    const spammer = post({ replyToId: root.id });
    const friend = post({ replyToId: root.id, following: true });
    const ad = post({ replyToId: root.id, promoted: true });
    const unmountedSpam = post({ replyToId: root.id });
    const list = {
      source: 'https://example.com',
      reason: 'spam',
      strict: [spammer.authorId, friend.authorId, ad.authorId, unmountedSpam.authorId].join('\n'),
      rest: '',
    };
    await chrome.storage.local.set({ [LISTS_KEY]: { version: 1, updated: 'now', lists: [list] } });
    addTweets([unmountedSpam]);
    const route: Route = {
      name: 'status',
      path: `/${root.handle}/status/${root.id}`,
      user: root.handle,
      id: root.id,
    };

    const mounted = [root, spammer, friend, ad];
    const datasets = await run(bots, route, mounted);

    mounted.forEach((p, i) => {
      expect(wouldFold(p.id)).toBe(folded(datasets[i]));
    });
    expect(wouldFold(spammer.id)).toBe(true);
    expect(wouldFold(friend.id)).toBe(false);
    expect(wouldFold(ad.id)).toBe(false);
    expect(wouldFold(unmountedSpam.id)).toBe(true);

    stop();
    expect(wouldFold(spammer.id)).toBe(false);
    expect(wouldFold(unmountedSpam.id)).toBe(false);
  });

  it('labels flagged posts with standalone wording when set to Label, and skips pacing and judges', async () => {
    const spammer = post();
    const aiBot = post();
    const otherFlagged = post();
    const ad = post({ promoted: true });
    const lists = [
      {
        source: 'https://example.com',
        reason: 'spam',
        strict: `${spammer.authorId}\n${ad.authorId}`,
        rest: '',
      },
      { source: 'https://example.com', reason: 'ai', strict: aiBot.authorId, rest: '' },
      {
        source: 'https://example.com',
        reason: 'unknown-code',
        strict: otherFlagged.authorId,
        rest: '',
      },
    ];
    await chrome.storage.local.set({ [LISTS_KEY]: { version: 1, updated: 'now', lists } });

    const datasets = await run(bots, home, [spammer, aiBot, otherFlagged, ad], {
      filtered: 'label',
    });
    expect(datasets.map(folded)).toEqual([false, false, false, false]);
    expect(datasets[0]?.elevenLabelled).toBe('bots');
    expect(datasets[0]?.elevenLabel).toBe('account flagged as spam');
    expect(datasets[1]?.elevenLabelled).toBe('bots');
    expect(datasets[1]?.elevenLabel).toBe('account flagged as AI slop');
    expect(datasets[2]?.elevenLabelled).toBe('bots');
    expect(datasets[2]?.elevenLabel).toBe('flagged account');
    expect(datasets[3]?.elevenLabelled).toBeUndefined();
    expect(wouldFold(spammer.id)).toBe(false);
    expect(wouldFold(aiBot.id)).toBe(false);

    // Collapsed lines keep their original wording.
    const collapsed = await run(bots, home, [spammer, aiBot, otherFlagged], {
      filtered: 'collapse',
    });
    expect(collapsed[0]?.elevenLabel).toBe(`@${spammer.handle} · flagged as spam · show`);
    expect(collapsed[1]?.elevenLabel).toBe(`@${aiBot.handle} · flagged as AI slop · show`);
    expect(collapsed[2]?.elevenLabel).toBe(`@${otherFlagged.handle} · flagged · show`);

    expect(bots.page?.({ strictness: 'standard', filtered: 'label' })?.pace).toEqual([]);
    expect(bots.page?.({ strictness: 'standard', filtered: 'collapse' })?.pace).toEqual([
      'replies',
      'timeline',
      'search',
    ]);
    expect(bots.page?.({ strictness: 'standard', filtered: 'hide' })?.pace).toEqual([
      'replies',
      'timeline',
      'search',
    ]);
  });
});

describe('Replies to strangers', () => {
  const answering = async (facts: Partial<TweetMeta>) => {
    const parent = post(facts);
    return run(strayReplies, home, [parent, post({ following: true, replyToId: parent.id })]);
  };

  it('leaves a reply alone unless X said the reader doesn’t follow who it answers', async () => {
    expect((await answering({})).map(folded)).toEqual([true, true]);
    expect((await answering({ following: undefined })).map(folded)).toEqual([false, false]);
  });

  it('leaves an ad and its replies alone', async () => {
    expect((await answering({ promoted: true })).map(folded)).toEqual([false, false]);
  });
});

describe('Reposts and quotes', () => {
  it('leaves an ad alone', async () => {
    const options = { quotes: 'collapse' };
    const quoteOf = newId();
    expect((await run(reposts, home, [post({ quoteOf })], options)).map(folded)).toEqual([true]);
    const ad = post({ quoteOf, promoted: true });
    expect((await run(reposts, home, [ad], options)).map(folded)).toEqual([false]);
  });

  it('applies per-person quote rules on Home and lists, leaving self-quotes alone', async () => {
    const quoted = post();
    const quoter = post({ quoteOf: quoted.id });
    const selfQuote = post({
      authorId: quoter.authorId,
      handle: quoter.handle,
      quoteOf: quoter.id,
    });
    const other = post({ quoteOf: quoted.id });
    try {
      // Global quotes: show, person rule: collapse.
      updatePeople(() => withPersonRule({}, quoter.authorId, quoter.handle, 'quotes', 'collapse'));
      const onHome = await run(reposts, home, [quoted, quoter, selfQuote, other], {
        reposts: 'show',
        quotes: 'show',
      });
      expect(onHome[1]?.elevenCollapsed).toBe('reposts');
      expect(onHome[1]?.elevenLabel).toBe(`Quote post by @${quoter.handle} · show`);
      expect(folded(onHome[2])).toBe(false);
      expect(folded(onHome[3])).toBe(false);

      // Lists too, but not search or profiles.
      const listRoute: Route = { name: 'list', path: '/i/lists/99', id: '99' };
      const onList = await run(reposts, listRoute, [quoted, quoter], {
        reposts: 'show',
        quotes: 'show',
      });
      expect(onList[1]?.elevenCollapsed).toBe('reposts');

      const searchRoute: Route = { name: 'search', path: '/search' };
      expect(
        folded(
          (
            await run(reposts, searchRoute, [quoted, quoter], { reposts: 'show', quotes: 'show' })
          )[1],
        ),
      ).toBe(false);

      // Global quotes: collapse, person rule: show overrides it.
      updatePeople(() => withPersonRule({}, quoter.authorId, quoter.handle, 'quotes', 'show'));
      const overridden = await run(reposts, home, [quoted, quoter, other], {
        reposts: 'show',
        quotes: 'collapse',
      });
      expect(folded(overridden[1])).toBe(false);
      expect(overridden[2]?.elevenCollapsed).toBe('reposts');

      // Pacing declares timeline when any person has a collapsing/hiding quotes rule.
      expect(reposts.page?.({ reposts: 'show', quotes: 'show' })?.pace).toEqual([]);
      updatePeople(() => withPersonRule({}, quoter.authorId, quoter.handle, 'quotes', 'hide'));
      expect(reposts.page?.({ reposts: 'show', quotes: 'show' })?.pace).toEqual(['timeline']);
      updatePeople(() => withPersonRule({}, quoter.authorId, quoter.handle, 'posts', 'hide'));
      expect(reposts.page?.({ reposts: 'show', quotes: 'show' })?.pace).toEqual([]);
    } finally {
      updatePeople(() => ({}));
    }
  });
});

describe('Why this post?', () => {
  const why1 = async (facts: Partial<TweetMeta>) => {
    const nav = h(
      'nav',
      {},
      h('div', { role: 'tablist' }, h('div', {}, h('div', { role: 'tab' }))),
    );
    nav.querySelector('[role="tab"]')?.setAttribute('aria-selected', 'true');
    document.body.replaceChildren(h('div', { 'data-testid': 'primaryColumn' }, nav, h('main', {})));
    const tweet = post(facts);
    addEntries([{ time: Date.now(), ids: [tweet.id], source: 'for_you_simclusters' }]);
    return (await run(why, home, [tweet]))[0]?.elevenWhy;
  };

  it('says nothing about a post when X didn’t say whether the reader follows its author', async () => {
    expect(await why1({})).toBe('Suggested · popular in your interests');
    expect(await why1({ following: undefined })).toBeUndefined();
  });
});
