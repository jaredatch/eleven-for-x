// "People you follow" view of a post's replies: pure path/count logic, old-client DOM behavior
// (including sharing the summary line with Hide mode), and non-support on X's new client.
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { events, receive } from '../src/core/bridge.ts';
import { filtered, restore } from '../src/core/collapse.ts';
import { h, watch } from '../src/core/dom.ts';
import {
  type Feature,
  type OptionSchema,
  type OptionValue,
  settingsOn,
  supports,
} from '../src/core/feature.ts';
import { LISTS_KEY } from '../src/core/lists.ts';
import { parseRoute, type Route } from '../src/core/route.ts';
import { resolve } from '../src/core/settings.ts';
import { addTweets, type TweetMeta } from '../src/core/tweets.ts';
import bots from '../src/features/bots/index.ts';
import { computeFollowView } from '../src/features/reply-triage/follow-view.ts';
import replyTriage from '../src/features/reply-triage/index.ts';
import { setXPage, xPage } from '../src/x/page.ts';
import { focusedPost, post as newPost, quote, row, timeline } from './helpers/x-new.ts';

let next = BigInt(Date.now() - 1288834974657) << 22n;
const newId = () => {
  next += 1n << 40n; // Minutes apart, so no reply is inhumanly fast.
  return String(next);
};
const settled = () => new Promise((resolve) => setTimeout(resolve));

const tweet = (facts: Partial<TweetMeta> = {}): TweetMeta => {
  const id = facts.id ?? newId();
  const made: TweetMeta = {
    id,
    authorId: `8${id}`,
    handle: `u${id.slice(-12)}`,
    blueVerified: true,
    orgVerified: false,
    following: false,
    followedBy: false,
    text: 'a reply',
    ...facts,
  };
  addTweets([made]);
  return made;
};

const cellOf = ({ id, handle }: TweetMeta, focused = false) =>
  h(
    'div',
    { 'data-testid': 'cellInnerDiv' },
    h(
      'article',
      { 'data-testid': 'tweet', role: 'article', tabindex: focused ? '-1' : '0' },
      h('a', { href: `/${handle}/status/${id}` }, h('time')),
    ),
  );

const menuFor = (handle: string) =>
  h('nav', {}, h('a', { 'data-testid': 'AppTabBar_Profile_Link', href: `/${handle}` }));

const list = h('div');
const show = (...cells: HTMLElement[]) => {
  list.replaceChildren(...cells);
  if (!list.isConnected) document.body.append(list);
};

const elOf = (meta: TweetMeta) =>
  [...document.querySelectorAll<HTMLElement>(xPage().post)].find(
    (el) => xPage().idOf(el) === meta.id,
  ) as HTMLElement;

const pathOf = ({ handle, id }: TweetMeta) => `/${handle}/status/${id}`;

/** Clicks the ::after summary line under the focused post. */
function clickSummaryLine() {
  const post = xPage().focused() as HTMLElement;
  const content = post.lastElementChild as HTMLElement;
  content.getBoundingClientRect = () => ({ bottom: 200 }) as DOMRect;
  post.dispatchEvent(
    new MouseEvent('click', { bubbles: true, cancelable: true, clientX: 300, clientY: 210 }),
  );
}

const summaryLine = () => {
  const el = document.querySelector<HTMLElement>('[data-eleven-summary]');
  if (!el) return undefined;
  expect(el).toBe(xPage().focused());
  return el.dataset.elevenSummary;
};

const menuButtons = () => [
  ...(document
    .getElementById('eleven-menu-host')
    ?.shadowRoot?.querySelectorAll<HTMLButtonElement>('button') ?? []),
];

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

const sent = vi.fn(async () => {});
Object.assign(chrome.runtime, { sendMessage: sent });
vi.stubGlobal('matchMedia', () => ({ matches: false }));

afterEach(async () => {
  for (const stop of stops) stop();
  stops = [];
  document.getElementById('eleven-menu-host')?.remove();
  document.documentElement.classList.remove('eleven');
  document.body.replaceChildren();
  list.replaceChildren();
  await settled();
  setXPage('old');
});

describe('computeFollowView', () => {
  it('counts only followed accounts other than author and reader, and keeps ancestors on the path', () => {
    const above = tweet({ following: true });
    const root = tweet({ handle: 'Author', authorId: 'id-author', replyToId: above.id });
    const authorReply = tweet({
      handle: 'Author',
      authorId: 'id-author',
      following: true,
      replyToId: root.id,
    });
    const viewerReply = tweet({ handle: 'Me', following: true, replyToId: root.id });
    const followerOnly = tweet({ following: false, followedBy: true, replyToId: root.id });
    const unknown = tweet({ following: undefined, replyToId: root.id });
    const ad = tweet({ following: true, promoted: true, replyToId: root.id });
    const mid1 = tweet({ following: false, replyToId: root.id });
    const mid2 = tweet({ following: false, replyToId: mid1.id });
    const friend = tweet({ following: true, replyToId: mid2.id });
    const afterFriend = tweet({ following: false, replyToId: friend.id });
    const stranger = tweet({ following: false, replyToId: root.id });

    const view = computeFollowView(root.id, root.handle, root.authorId, 'me');
    expect(view.followed).toBe(1);
    expect(view.loaded.has(above.id)).toBe(false);
    expect(view.loaded.has(root.id)).toBe(false);
    expect(view.loaded.has(ad.id)).toBe(false);
    expect(view.loaded.size).toBe(9);

    for (const kept of [authorReply, viewerReply, unknown, mid1, mid2, friend]) {
      expect(view.kept.has(kept.id), kept.handle).toBe(true);
    }
    for (const hidden of [followerOnly, afterFriend, stranger]) {
      expect(view.kept.has(hidden.id), hidden.handle).toBe(false);
    }
  });

  it('keeps ancestors for detached sub-chains in extraIds without walking above root', () => {
    const root = tweet({ conversationId: 'conv-detached' });
    const looseParent = tweet({
      following: false,
      replyToId: '999999999999',
      conversationId: 'conv-detached',
    });
    const looseFriend = tweet({
      following: true,
      replyToId: looseParent.id,
      conversationId: 'conv-detached',
    });
    const view = computeFollowView(
      root.id,
      root.handle,
      root.authorId,
      undefined,
      new Set([looseFriend.id]),
    );
    expect(view.followed).toBe(1);
    expect(view.kept.has(looseFriend.id)).toBe(true);
    expect(view.kept.has(looseParent.id)).toBe(true);
    expect(view.loaded.size).toBe(2);
  });

  it('rejects unrelated replies, stand-alone posts, and conflicting conversations (including under accepted parents)', () => {
    const root = tweet({ conversationId: 'conv-root' });
    const unrelatedRoot = tweet({ following: true, conversationId: 'conv-other' });
    const unrelatedReply = tweet({
      following: true,
      replyToId: unrelatedRoot.id,
      conversationId: 'conv-other',
    });
    const otherConvReply = tweet({
      following: true,
      replyToId: '888888888888',
      conversationId: 'conv-third',
    });
    const standAloneStranger = tweet({ following: false });
    const acceptedDetached = tweet({ following: false, replyToId: '777777777777' });
    const conflictingChild = tweet({
      following: true,
      replyToId: acceptedDetached.id,
      conversationId: 'conv-wrong',
    });
    const conflictingGrandchild = tweet({
      following: true,
      replyToId: conflictingChild.id,
    });
    const conflictingDirect = tweet({
      following: true,
      replyToId: root.id,
      conversationId: 'conv-wrong',
    });

    const view = computeFollowView(
      root.id,
      root.handle,
      root.authorId,
      undefined,
      new Set([
        unrelatedRoot.id,
        unrelatedReply.id,
        otherConvReply.id,
        standAloneStranger.id,
        acceptedDetached.id,
      ]),
    );
    expect(view.followed).toBe(0);
    expect([...view.loaded]).toEqual([acceptedDetached.id]);
    expect(view.loaded.has(conflictingChild.id)).toBe(false);
    expect(view.loaded.has(conflictingGrandchild.id)).toBe(false);
    expect(view.loaded.has(conflictingDirect.id)).toBe(false);
  });

  it('rejects conflicting conversation ids within a chain even when the focused post’s own is unknown', () => {
    const root = tweet({ conversationId: undefined });
    const directA = tweet({ following: false, replyToId: root.id, conversationId: 'conv-A' });
    const childB = tweet({ following: true, replyToId: directA.id, conversationId: 'conv-B' });
    // Missing conversation id in the middle is not a conflict, but a different known id below it is.
    const midUnknown = tweet({ following: false, replyToId: directA.id });
    const grandChildB = tweet({
      following: true,
      replyToId: midUnknown.id,
      conversationId: 'conv-B',
    });
    // Missing conversation id alone stays eligible.
    const grandChildUnknown = tweet({ following: true, replyToId: midUnknown.id });
    // Detached chain with conflicting known conversation ids.
    const detachedA = tweet({
      following: false,
      replyToId: '666666666666',
      conversationId: 'conv-A',
    });
    const detachedB = tweet({
      following: true,
      replyToId: detachedA.id,
      conversationId: 'conv-B',
    });

    const view = computeFollowView(
      root.id,
      root.handle,
      root.authorId,
      undefined,
      new Set([detachedB.id]),
    );
    expect(view.followed).toBe(1);
    expect(view.loaded.has(directA.id)).toBe(true);
    expect(view.loaded.has(midUnknown.id)).toBe(true);
    expect(view.loaded.has(grandChildUnknown.id)).toBe(true);
    expect(view.loaded.has(childB.id)).toBe(false);
    expect(view.loaded.has(grandChildB.id)).toBe(false);
    expect(view.loaded.has(detachedB.id)).toBe(false);
  });

  it('keeps every ancestor in chains deeper than 100 levels without a depth cap', () => {
    const root = tweet();
    const chain: TweetMeta[] = [];
    let parentId = root.id;
    for (let i = 0; i < 101; i++) {
      const stranger = tweet({ following: false, replyToId: parentId });
      chain.push(stranger);
      parentId = stranger.id;
    }
    const friend = tweet({ following: true, replyToId: parentId });

    const view = computeFollowView(root.id, root.handle, root.authorId, undefined);
    expect(view.followed).toBe(1);
    expect(view.loaded.size).toBe(102);
    expect(view.kept.size).toBe(102);
    expect(view.kept.has(chain[0]?.id ?? '')).toBe(true);
    expect(view.kept.has(friend.id)).toBe(true);
  });
});

describe('“People you follow” view on the old client', () => {
  beforeEach(() => setXPage('old'));

  it('does not offer the view without a loaded reply from a followed non-author, non-reader', async () => {
    const root = tweet({ handle: 'Author', authorId: 'auth-1' });
    const authorReply = tweet({
      handle: 'Author',
      authorId: 'auth-1',
      following: true,
      replyToId: root.id,
    });
    const viewerReply = tweet({ handle: 'Viewer', following: true, replyToId: root.id });
    const followerOnly = tweet({ following: false, followedBy: true, replyToId: root.id });
    const unknown = tweet({ following: undefined, replyToId: root.id });
    const ad = tweet({ following: true, promoted: true, replyToId: root.id });
    const stranger = tweet({ following: false, replyToId: root.id });

    document.body.prepend(menuFor('Viewer'));
    show(
      cellOf(root, true),
      ...[authorReply, viewerReply, followerOnly, unknown, ad, stranger].map((p) => cellOf(p)),
    );
    start(replyTriage, pathOf(root));
    await settled();
    expect(summaryLine()).toBeUndefined();
  });

  it('ignores unrelated replies, stand-alone posts, reposts, detached resolutions, and late ads', async () => {
    const root = tweet({ conversationId: 'c1' });
    const friend = tweet({ following: true, replyToId: root.id, conversationId: 'c1' });
    const unrelatedRoot = tweet({ following: false, conversationId: 'c2' });
    const unrelatedFollowedReply = tweet({
      following: true,
      replyToId: unrelatedRoot.id,
      conversationId: 'c2',
    });
    const unrelatedRepost = tweet({ following: false, repostOf: unrelatedRoot.id });
    const missingParentId = newId();
    const detachedStranger = tweet({ following: false, replyToId: missingParentId });
    const lateAd = tweet({ following: false, replyToId: root.id, conversationId: 'c1' });

    show(
      cellOf(root, true),
      cellOf(friend),
      cellOf(unrelatedRoot),
      cellOf(unrelatedFollowedReply),
      cellOf(unrelatedRepost),
      cellOf(detachedStranger),
      cellOf(lateAd),
    );
    const { data } = start(replyTriage, pathOf(root));
    await settled();

    expect(summaryLine()).toBe('People you follow · 1');

    clickSummaryLine();
    await settled();
    expect(summaryLine()).toBe('People you follow · 1 of 3 loaded · show all');
    expect(elOf(detachedStranger).dataset.elevenAside).toBe('reply-triage');
    expect(elOf(lateAd).dataset.elevenAside).toBe('reply-triage');
    expect(elOf(unrelatedRoot).dataset.elevenAside).toBeUndefined();
    expect(elOf(unrelatedFollowedReply).dataset.elevenAside).toBeUndefined();
    expect(elOf(unrelatedRepost).dataset.elevenAside).toBeUndefined();

    // Missing parent resolves to another conversation, and lateAd turns out to be promoted.
    tweet({ id: missingParentId, following: false, conversationId: 'c3' });
    addTweets([{ ...lateAd, promoted: true }]);
    data();
    await settled();
    expect(summaryLine()).toBe('People you follow · 1 of 1 loaded · show all');
    expect(elOf(detachedStranger).dataset.elevenAside).toBeUndefined();
    expect(elOf(lateAd).dataset.elevenAside).toBeUndefined();
  });

  it('offers the view, toggles setting non-kept replies aside without logging them, and puts everything back', async () => {
    window.dispatchEvent(new Event('pagehide'));
    sent.mockClear();

    const root = tweet({ handle: 'Author', authorId: 'auth-2' });
    const authorReply = tweet({ handle: 'Author', authorId: 'auth-2', replyToId: root.id });
    const viewerReply = tweet({ handle: 'Reader', replyToId: root.id });
    const ancestor = tweet({ following: false, replyToId: root.id });
    const friend = tweet({ following: true, replyToId: ancestor.id });
    const unknown = tweet({ following: undefined, replyToId: root.id });
    const ad = tweet({ following: false, promoted: true, replyToId: root.id });
    const stranger = tweet({ following: false, replyToId: root.id });
    const followerOnly = tweet({ following: false, followedBy: true, replyToId: root.id });
    const unverified = tweet({ following: false, blueVerified: false, replyToId: root.id });
    const reopened = tweet({ following: false, blueVerified: false, replyToId: root.id });
    const restoredOne = tweet({ following: false, blueVerified: false, replyToId: root.id });
    const botReply = tweet({ following: false, replyToId: root.id });
    await flag(botReply);

    document.body.prepend(menuFor('Reader'));
    const all = [
      authorReply,
      viewerReply,
      ancestor,
      friend,
      unknown,
      ad,
      stranger,
      followerOnly,
      unverified,
      reopened,
      restoredOne,
      botReply,
    ];
    show(cellOf(root, true), ...all.map((p) => cellOf(p)));
    start(bots, pathOf(root), { filtered: 'collapse' });
    start(replyTriage, pathOf(root));
    await settled();

    elOf(reopened).click();
    restore(restoredOne.id);
    await settled();
    window.dispatchEvent(new Event('pagehide'));
    sent.mockClear();
    const loggedBefore = filtered().map((e) => e.id);

    expect(summaryLine()).toBe('People you follow · 1');
    expect(xPage().focused()?.dataset.elevenFollowView).toBeUndefined();

    // Line counts followed replies (1) of loaded non-ad replies (11), from X's data alone.
    clickSummaryLine();
    await settled();
    expect(summaryLine()).toBe('People you follow · 1 of 11 loaded · show all');
    expect(xPage().focused()?.dataset.elevenFollowView).toBe('');

    for (const kept of [authorReply, viewerReply, ancestor, friend, unknown, ad]) {
      expect(elOf(kept).dataset.elevenAside, kept.id).toBeUndefined();
    }
    for (const hidden of [stranger, followerOnly, unverified, reopened, restoredOne, botReply]) {
      expect(elOf(hidden).dataset.elevenAside, hidden.id).toBe('reply-triage');
    }
    expect(elOf(botReply).dataset.elevenCollapsed).toBe('bots');

    // Setting aside itself is never logged or counted.
    window.dispatchEvent(new Event('pagehide'));
    expect(sent).not.toHaveBeenCalled();
    expect(filtered().map((e) => e.id)).toEqual(loggedBefore);

    // Turn the view OFF: everything returns to its exact previous state.
    clickSummaryLine();
    await settled();
    expect(summaryLine()).toBe('People you follow · 1');
    expect(xPage().focused()?.dataset.elevenFollowView).toBeUndefined();
    for (const p of all) expect(elOf(p).dataset.elevenAside).toBeUndefined();
    expect(elOf(botReply).dataset.elevenCollapsed).toBe('bots');
    expect(elOf(unverified).dataset.elevenCollapsed).toBe('reply-triage');
    expect(elOf(reopened).dataset.elevenOpen).toBe('');
    expect(elOf(restoredOne).dataset.elevenCollapsed).toBeUndefined();
  });

  it('exempts a path reply from reply triage only while the view is on, and leaves Bots untouched', async () => {
    const root = tweet();
    const unverifiedParent = tweet({ following: false, blueVerified: false, replyToId: root.id });
    const friendOnUnverified = tweet({ following: true, replyToId: unverifiedParent.id });
    const botParent = tweet({ following: false, replyToId: root.id });
    const friendOnBot = tweet({ following: true, replyToId: botParent.id });
    await flag(botParent);

    show(
      cellOf(root, true),
      cellOf(unverifiedParent),
      cellOf(friendOnUnverified),
      cellOf(botParent),
      cellOf(friendOnBot),
    );
    const runningBots = start(bots, pathOf(root), { filtered: 'hide' });
    start(replyTriage, pathOf(root), { filtered: 'collapse' });
    await settled();

    expect(elOf(unverifiedParent).dataset.elevenCollapsed).toBe('reply-triage');
    expect(elOf(friendOnUnverified).dataset.elevenHidden).toBe('answers');
    expect(elOf(botParent).dataset.elevenHidden).toBe('bots');
    expect(elOf(friendOnBot).dataset.elevenHidden).toBe('answers');
    expect(summaryLine()).toBe('People you follow · 2');

    clickSummaryLine();
    await settled();

    expect(elOf(unverifiedParent).dataset.elevenCollapsed).toBeUndefined();
    expect(elOf(friendOnUnverified).dataset.elevenHidden).toBeUndefined();
    expect(elOf(botParent).dataset.elevenHidden).toBe('bots');
    expect(elOf(friendOnBot).dataset.elevenHidden).toBe('answers');
    expect(summaryLine()).toBe('People you follow · 2 of 4 loaded · show all');

    // Switching Bots off while the view is on does not make the line's numbers stale.
    runningBots.stop();
    await settled();
    expect(summaryLine()).toBe('People you follow · 2 of 4 loaded · show all');
    expect(elOf(botParent).dataset.elevenHidden).toBeUndefined();
    expect(elOf(friendOnBot).dataset.elevenHidden).toBeUndefined();

    // Turning the view OFF folds unverifiedParent again and hides friendOnUnverified as its answer.
    clickSummaryLine();
    await settled();
    expect(elOf(unverifiedParent).dataset.elevenCollapsed).toBe('reply-triage');
    expect(elOf(friendOnUnverified).dataset.elevenHidden).toBe('answers');
  });

  it('folds, logs and counts replies loaded during the view as usual, while setting non-kept ones aside', async () => {
    const root = tweet();
    const firstFriend = tweet({ following: true, replyToId: root.id });
    const earlierStranger = tweet({ following: false, replyToId: root.id });
    show(cellOf(root, true), cellOf(firstFriend), cellOf(earlierStranger));
    const { data } = start(replyTriage, pathOf(root));
    await settled();

    clickSummaryLine();
    await settled();
    expect(summaryLine()).toBe('People you follow · 1 of 2 loaded · show all');
    expect(elOf(earlierStranger).dataset.elevenAside).toBe('reply-triage');
    window.dispatchEvent(new Event('pagehide'));
    sent.mockClear();

    const newUnverified = tweet({ following: false, blueVerified: false, replyToId: root.id });
    const answerToUnverified = tweet({ following: false, replyToId: newUnverified.id });
    const newVerified = tweet({ following: false, replyToId: root.id });
    const secondFriend = tweet({ following: true, replyToId: earlierStranger.id });
    list.append(
      cellOf(newUnverified),
      cellOf(answerToUnverified),
      cellOf(newVerified),
      cellOf(secondFriend),
    );
    data();
    await settled();

    expect(summaryLine()).toBe('People you follow · 2 of 6 loaded · show all');
    expect(elOf(earlierStranger).dataset.elevenAside).toBeUndefined();
    expect(elOf(secondFriend).dataset.elevenAside).toBeUndefined();
    expect(elOf(newUnverified).dataset.elevenAside).toBe('reply-triage');
    expect(elOf(answerToUnverified).dataset.elevenAside).toBe('reply-triage');
    expect(elOf(newVerified).dataset.elevenAside).toBe('reply-triage');

    expect(elOf(newUnverified).dataset.elevenCollapsed).toBe('reply-triage');
    expect(elOf(answerToUnverified).dataset.elevenHidden).toBe('answers');
    expect(filtered().map((e) => e.id)).toContain(newUnverified.id);
    expect(filtered().map((e) => e.id)).not.toContain(newVerified.id);
    window.dispatchEvent(new Event('pagehide'));
    expect(sent).toHaveBeenCalledWith({ type: 'filtered', counts: { 'reply-triage': 1 } });

    clickSummaryLine();
    await settled();
    expect(elOf(newUnverified).dataset.elevenAside).toBeUndefined();
    expect(elOf(newUnverified).dataset.elevenCollapsed).toBe('reply-triage');
    expect(elOf(answerToUnverified).dataset.elevenHidden).toBe('answers');
    expect(elOf(newVerified).dataset.elevenAside).toBeUndefined();
  });

  it('gives the same result for a detached path reply whether data or DOM arrives first', async () => {
    for (const order of ['data-first', 'dom-first'] as const) {
      const root = tweet();
      const friend = tweet({ following: true, replyToId: root.id });
      show(cellOf(root, true), cellOf(friend));
      const { data, stop } = start(replyTriage, pathOf(root));
      await settled();

      clickSummaryLine();
      await settled();
      const loggedBefore = filtered().map((e) => e.id);

      const missingParent = newId();
      const detachedAncestorMeta: TweetMeta = {
        id: newId(),
        authorId: 'a-detached',
        handle: 'detached',
        blueVerified: false,
        orgVerified: false,
        following: false,
        followedBy: false,
        replyToId: missingParent,
        text: 'detached ancestor',
      };
      const detachedFriendMeta: TweetMeta = {
        id: newId(),
        authorId: 'a-dfriend',
        handle: 'dfriend',
        blueVerified: true,
        orgVerified: false,
        following: true,
        followedBy: false,
        replyToId: detachedAncestorMeta.id,
        text: 'detached friend',
      };

      if (order === 'data-first') {
        addTweets([detachedAncestorMeta, detachedFriendMeta]);
        data();
        list.append(cellOf(detachedAncestorMeta), cellOf(detachedFriendMeta));
      } else {
        list.append(cellOf(detachedAncestorMeta), cellOf(detachedFriendMeta));
        await settled();
        addTweets([detachedAncestorMeta, detachedFriendMeta]);
        data();
      }
      await settled();

      expect(elOf(detachedAncestorMeta).dataset.elevenCollapsed, order).toBeUndefined();
      expect(elOf(detachedAncestorMeta).dataset.elevenAside, order).toBeUndefined();
      expect(elOf(detachedFriendMeta).dataset.elevenAside, order).toBeUndefined();
      expect(
        filtered().map((e) => e.id),
        order,
      ).toEqual(loggedBefore);
      stop();
    }
  });

  it.each([false, true])(
    'preserves Bots ownership when two rows mount in one batch (followView: %s)',
    async (followView) => {
      const root = tweet();
      const friend = tweet({ following: true, replyToId: root.id });
      const first = tweet({ following: false, blueVerified: false, replyToId: root.id });
      const flagged = tweet({ following: false, blueVerified: false, replyToId: root.id });
      await flag(flagged);

      show(cellOf(root, true), cellOf(friend));
      start(bots, pathOf(root), { filtered: 'hide' });
      start(replyTriage, pathOf(root), { filtered: 'collapse', followView });
      await settled();

      // Append both rows in one DOM operation: reply triage's watcher for `first` must never treat
      // `flagged` ahead of Bots' watcher.
      const batch = document.createDocumentFragment();
      batch.append(cellOf(first), cellOf(flagged));
      list.append(batch);
      await settled();

      expect(elOf(first).dataset.elevenCollapsed).toBe('reply-triage');
      expect(elOf(flagged).dataset.elevenHidden).toBe('bots');
      expect(elOf(flagged).dataset.elevenCollapsed).toBeUndefined();
    },
  );

  it('clears data-eleven-aside on a detached node reinserted after the view goes off on the next pass', async () => {
    const root = tweet();
    const friend = tweet({ following: true, replyToId: root.id });
    const stranger = tweet({ following: false, replyToId: root.id });
    const strangerCell = cellOf(stranger);
    show(cellOf(root, true), cellOf(friend), strangerCell);
    const { data } = start(replyTriage, pathOf(root));
    await settled();

    clickSummaryLine();
    await settled();
    expect(elOf(stranger).dataset.elevenAside).toBe('reply-triage');

    // Detach the node while the view is on, turn the view off, reinsert, and run a full pass.
    strangerCell.remove();
    clickSummaryLine();
    await settled();
    list.append(strangerCell);
    data();
    await settled();
    expect(elOf(stranger).dataset.elevenAside).toBeUndefined();
  });

  it('ends when leaving the page and stays off on return', async () => {
    const root = tweet();
    const friend = tweet({ following: true, replyToId: root.id });
    const stranger = tweet({ following: false, replyToId: root.id });
    show(cellOf(root, true), cellOf(friend), cellOf(stranger));
    const { go } = start(replyTriage, pathOf(root));
    await settled();

    clickSummaryLine();
    await settled();
    expect(elOf(stranger).dataset.elevenAside).toBe('reply-triage');

    go('/home');
    await settled();
    expect(elOf(stranger).dataset.elevenAside).toBeUndefined();
    expect(summaryLine()).toBeUndefined();

    go(pathOf(root));
    await settled();
    expect(summaryLine()).toBe('People you follow · 1');
    expect(elOf(stranger).dataset.elevenAside).toBeUndefined();
  });

  it('combines with Hide mode in one line, closes stale menus on count changes, and re-checks before turning on', async () => {
    const root = tweet();
    const friend = tweet({ following: true, replyToId: root.id });
    const unverified1 = tweet({ following: false, blueVerified: false, replyToId: root.id });
    const unverified2 = tweet({ following: false, blueVerified: false, replyToId: root.id });
    const verified = tweet({ following: false, replyToId: root.id });
    show(
      cellOf(root, true),
      cellOf(friend),
      cellOf(unverified1),
      cellOf(unverified2),
      cellOf(verified),
    );
    const { data } = start(replyTriage, pathOf(root), { filtered: 'hide' });
    await settled();

    expect(summaryLine()).toBe('People you follow · 1 · 2 replies hidden ▾');
    expect(document.querySelectorAll('[data-eleven-summary]')).toHaveLength(1);

    clickSummaryLine();
    expect(menuButtons().map((b) => b.textContent)).toEqual([
      'People you follow · 1',
      'Show 2 hidden replies',
    ]);
    const staleFollowButton = menuButtons()[0];

    const friend2 = tweet({ following: true, replyToId: root.id });
    list.append(cellOf(friend2));
    data();
    await settled();
    expect(document.getElementById('eleven-menu-host')).toBeNull();
    expect(summaryLine()).toBe('People you follow · 2 · 2 replies hidden ▾');

    addTweets([
      { ...friend, promoted: true },
      { ...friend2, promoted: true },
    ]);
    data();
    await settled();
    expect(summaryLine()).toBe('2 replies hidden · show');
    staleFollowButton?.click();
    await settled();
    expect(xPage().focused()?.dataset.elevenFollowView).toBeUndefined();
    expect(elOf(verified).dataset.elevenAside).toBeUndefined();

    const friend3 = tweet({ following: true, replyToId: root.id });
    list.append(cellOf(friend3));
    data();
    await settled();
    expect(summaryLine()).toBe('People you follow · 1 · 2 replies hidden ▾');

    clickSummaryLine();
    menuButtons()[0]?.click();
    await settled();
    expect(document.getElementById('eleven-menu-host')).toBeNull();
    expect(summaryLine()).toBe('People you follow · 1 of 4 loaded · show all');
    expect(elOf(verified).dataset.elevenAside).toBe('reply-triage');

    clickSummaryLine();
    await settled();
    expect(summaryLine()).toBe('People you follow · 1 · 2 replies hidden ▾');
    expect(elOf(verified).dataset.elevenAside).toBeUndefined();

    clickSummaryLine();
    menuButtons()[1]?.click();
    await settled();
    expect(elOf(unverified1).dataset.elevenCollapsed).toBe('reply-triage');
    expect(summaryLine()).toBe('People you follow · 1');

    clickSummaryLine();
    await settled();
    expect(document.getElementById('eleven-menu-host')).toBeNull();
    expect(summaryLine()).toBe('People you follow · 1 of 4 loaded · show all');
  });

  it('restores the active line when the focused post remounts, respects followView: false, and hides aside cells in CSS', async () => {
    const style = h('style', {}, readFileSync('src/core/core.css', 'utf8'));
    document.head.append(style);
    document.documentElement.classList.add('eleven');
    try {
      const root = tweet();
      const friend = tweet({ following: true, replyToId: root.id });
      const stranger = tweet({ following: false, replyToId: root.id });
      show(cellOf(root, true), cellOf(friend), cellOf(stranger));
      const running = start(replyTriage, pathOf(root));
      await settled();

      clickSummaryLine();
      await settled();
      expect(summaryLine()).toBe('People you follow · 1 of 2 loaded · show all');
      expect(
        [...elOf(stranger).children].every((child) => getComputedStyle(child).display === 'none'),
      ).toBe(true);

      show(cellOf(friend), cellOf(stranger));
      await settled();
      expect(summaryLine()).toBeUndefined();
      show(cellOf(root, true), cellOf(friend), cellOf(stranger));
      await settled();
      expect(summaryLine()).toBe('People you follow · 1 of 2 loaded · show all');
      expect(xPage().focused()?.dataset.elevenFollowView).toBe('');
      running.stop();

      start(replyTriage, pathOf(root), { followView: false });
      await settled();
      expect(summaryLine()).toBeUndefined();
    } finally {
      style.remove();
    }
  });

  it('keeps the line on the post underneath while one of its photos is open and after it closes', async () => {
    const root = tweet();
    const friend = tweet({ following: true, replyToId: root.id });
    const stranger = tweet({ following: false, replyToId: root.id });
    show(cellOf(root, true), cellOf(friend), cellOf(stranger));
    const running = start(replyTriage, pathOf(root));
    await settled();
    clickSummaryLine();
    await settled();
    const under = xPage().focused() as HTMLElement;
    const line = 'People you follow · 1 of 2 loaded · show all';
    expect(under.dataset.elevenSummary).toBe(line);

    // X draws the post again beside its photo, with its replies, in #layers: before the page.
    const copy = cellOf(root, true);
    const layers = h('div', { id: 'layers' }, h('div', {}, copy, cellOf(friend), cellOf(stranger)));
    running.go(`${pathOf(root)}/photo/1`);
    document.body.prepend(layers);
    await settled();
    expect(xPage().focused()).toBe(copy);
    for (const post of [copy, under]) {
      expect(post.dataset.elevenSummary).toBe(line);
      expect(post.dataset.elevenFollowView).toBe('');
    }

    // Closing the photo: the address changes first, then the copy goes. Nothing mounts.
    running.go(pathOf(root));
    layers.remove();
    await settled();
    expect(under.dataset.elevenSummary).toBe(line);
    expect(under.dataset.elevenFollowView).toBe('');
    expect(document.querySelectorAll('[data-eleven-summary]')).toHaveLength(1);
  });

  it('does not take what is above the post for a reply because a copy beside a photo comes first', async () => {
    // X drew a post above this one without saying in its data that this one answers it.
    const parent = tweet({ blueVerified: false });
    const root = tweet();
    const reply = tweet({ blueVerified: false, replyToId: root.id });
    show(cellOf(parent), cellOf(root, true), cellOf(reply));
    const running = start(replyTriage, pathOf(root), { filtered: 'collapse' });
    await settled();
    expect(elOf(parent).dataset.elevenCollapsed).toBeUndefined();
    expect(elOf(reply).dataset.elevenCollapsed).toBe('reply-triage');

    const layers = h('div', { id: 'layers' }, h('div', {}, cellOf(root, true), cellOf(reply)));
    running.go(`${pathOf(root)}/photo/1`);
    document.body.prepend(layers);
    await settled();
    running.data();
    await settled();
    expect(list.firstElementChild?.getAttribute('data-eleven-collapsed')).toBeNull();

    running.go(pathOf(root));
    layers.remove();
    await settled();
    expect(elOf(parent).dataset.elevenCollapsed).toBeUndefined();
    expect(elOf(reply).dataset.elevenCollapsed).toBe('reply-triage');
  });

  it('reports replyView state to the page script on toggle, navigation, sub-route, and stop', async () => {
    const scope = new AbortController();
    const sentStates: boolean[] = [];
    const asideWhenSent: Array<string | undefined> = [];

    try {
      const root = tweet();
      const friend = tweet({ following: true, replyToId: root.id });
      const stranger = tweet({ following: false, replyToId: root.id });
      show(cellOf(root, true), cellOf(friend), cellOf(stranger));

      receive<boolean>(
        events.replyView,
        (active) => {
          sentStates.push(active);
          asideWhenSent.push(elOf(stranger)?.dataset.elevenAside);
        },
        scope.signal,
      );

      const running = start(replyTriage, pathOf(root));
      await settled();
      // Nothing sent while the view has never been turned on.
      expect(sentStates).toEqual([]);

      // Turning the view on notifies the page script BEFORE hiding replies; turning it off
      // restores replies before releasing the hold.
      clickSummaryLine();
      await settled();
      expect(sentStates).toEqual([true]);
      expect(asideWhenSent).toEqual([undefined]);
      expect(elOf(stranger).dataset.elevenAside).toBe('reply-triage');

      clickSummaryLine();
      await settled();
      expect(sentStates).toEqual([true, false]);
      expect(asideWhenSent).toEqual([undefined, undefined]);
      expect(elOf(stranger).dataset.elevenAside).toBeUndefined();

      // Turning on again, then opening a photo on the same post and returning does not resend
      // anything: the page script keeps the flag across same-post sub-routes.
      clickSummaryLine();
      await settled();
      expect(sentStates).toEqual([true, false, true]);

      running.go(`${pathOf(root)}/photo/1`);
      running.go(pathOf(root));
      await settled();
      expect(sentStates).toEqual([true, false, true]);

      // Navigating to /quotes under the same status id is a departure: view turns off and sends false.
      running.go(`${pathOf(root)}/quotes`);
      await settled();
      expect(sentStates).toEqual([true, false, true, false]);
      expect(elOf(stranger).dataset.elevenAside).toBeUndefined();

      // Returning and turning on again, then navigating away from the post sends false.
      running.go(pathOf(root));
      await settled();
      clickSummaryLine();
      await settled();
      running.go('/home');
      await settled();
      expect(sentStates).toEqual([true, false, true, false, true, false]);

      // Returning and turning the view on, then restarting the feature on an option change sends
      // false on stop, leaves the view off, and clicking the line again sends true.
      running.go(pathOf(root));
      await settled();
      clickSummaryLine();
      await settled();
      expect(sentStates).toEqual([true, false, true, false, true, false, true]);

      running.stop();
      expect(sentStates).toEqual([true, false, true, false, true, false, true, false]);

      const restarted = start(replyTriage, pathOf(root), { ratio: true });
      await settled();
      expect(sentStates).toEqual([true, false, true, false, true, false, true, false]);
      expect(summaryLine()).toBe('People you follow · 1');

      clickSummaryLine();
      await settled();
      expect(sentStates).toEqual([true, false, true, false, true, false, true, false, true]);
      restarted.stop();
      expect(sentStates).toEqual([true, false, true, false, true, false, true, false, true, false]);

      // Starting and stopping while the view is off never emits spurious messages.
      sentStates.length = 0;
      const idle = start(replyTriage, pathOf(root));
      await settled();
      idle.stop();
      expect(sentStates).toEqual([]);
    } finally {
      scope.abort();
    }
  });
});

describe('“People you follow” view on X’s new client', () => {
  beforeEach(() => setXPage('new'));

  it('is disabled by settingsOn: no line, no pacing from it, no exemption, and nothing set aside', async () => {
    expect(supports(replyTriage, 'new', 'followView')).toBe(false);
    expect(supports(replyTriage, 'new', 'highlight')).toBe(true);
    expect(supports(replyTriage, 'new', 'filtered')).toBe(true);

    const onNew = settingsOn(
      resolve({ features: { 'reply-triage': { on: true, opts: { filtered: 'label' } } } }, [
        replyTriage,
      ]),
      [replyTriage],
      'new',
    );
    const opts = onNew.features['reply-triage']?.options ?? {};
    expect(opts.followView).toBe(false);
    expect(replyTriage.page?.(opts as never)?.pace).toEqual([]);

    const root = tweet();
    const unverifiedParent = tweet({ following: false, blueVerified: false, replyToId: root.id });
    const friend = tweet({ following: true, replyToId: unverifiedParent.id });
    const stranger = tweet({ following: false, replyToId: root.id });
    const focused = focusedPost(quote('901'));
    focused
      .querySelector('article')
      ?.append(h('a', { href: `/${root.handle}/status/${root.id}/analytics` }, '12 views'));
    document.body.append(
      timeline(
        row(focused),
        row(newPost(unverifiedParent.id, { handle: unverifiedParent.handle })),
        row(newPost(friend.id, { handle: friend.handle })),
        row(newPost(stranger.id, { handle: stranger.handle })),
      ),
    );

    const collapseOnNew = settingsOn(resolve({}, [replyTriage]), [replyTriage], 'new');
    start(replyTriage, pathOf(root), collapseOnNew.features['reply-triage']?.options);
    await settled();

    expect(summaryLine()).toBeUndefined();
    expect(elOf(unverifiedParent).dataset.elevenCollapsed).toBe('reply-triage');
    expect(elOf(stranger).dataset.elevenAside).toBeUndefined();
  });
});
