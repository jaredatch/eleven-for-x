import { events, send } from '../../core/bridge.ts';
import {
  clearAside,
  isShown,
  onShown,
  registerJudge,
  release,
  releaseAll,
  setAside,
  treat,
} from '../../core/collapse.ts';
import { h } from '../../core/dom.ts';
import { defineFeature } from '../../core/feature.ts';
import { isPostPage, type Route } from '../../core/route.ts';
import { filteredNote } from '../../core/stats.ts';
import { answeredBy, getTweet, snowflakeTime, type TweetMeta } from '../../core/tweets.ts';
import { accountAge, lopsidedFollows } from '../../core/users.ts';
import { closeMenu, openMenu } from '../../ui/menu.ts';
import { xPage } from '../../x/page.ts';
import { filterable, followViewer } from '../../x/surface.ts';
import { computeFollowView, EMPTY_FOLLOW_VIEW, type FollowView } from './follow-view.ts';

const DAY = 24 * 60 * 60 * 1000;
/** Links in the focused post to pages about itself. A post quoted in it has none. */
const ownPages = 'a[href$="/analytics"], a[href$="/quotes"]';

/**
 * The fewest seconds a person plausibly needs to post this reply: a few to notice the post and
 * react, plus typing time at a pace few people reach. Leading @mentions and links aren't typed.
 * Capped, because past a minute a long reply could have been drafted or pasted.
 */
function fastestHumanReply(text: string): number {
  const typed = text
    .replace(/^(?:@\w+\s+)+/, '')
    .replace(/https?:\/\/\S+/g, '')
    .trim();
  return Math.min(60, 3 + [...typed].length / 8);
}

/**
 * Seconds between a post and this reply to it, when that is faster than a person could have
 * written it. Times come from the two ids, so the parent needn't be loaded.
 */
export function fastReply(reply: Pick<TweetMeta, 'id' | 'replyToId' | 'text'>): number | undefined {
  if (!reply.replyToId) return undefined;
  const seconds = (snowflakeTime(reply.id) - snowflakeTime(reply.replyToId)) / 1000;
  return seconds >= 0 && seconds < fastestHumanReply(reply.text) ? Math.floor(seconds) : undefined;
}

/** Grok Bot (@bot), by account id: handles change. */
const BOT_ID = '2085838061347217408';

/**
 * A reply that is one half of an exchange with @bot: someone summoning it ("@bot save this to my
 * bookmarks"), or its answer. A summon names it in the text; replying to one of its posts doesn't
 * count, and neither does @bot continuing a thread of its own.
 */
export function botRequest(
  reply: Pick<TweetMeta, 'authorId' | 'mentions' | 'replyToUserId'>,
): 'request' | 'answer' | undefined {
  if (reply.authorId !== BOT_ID) return reply.mentions?.includes(BOT_ID) ? 'request' : undefined;
  return reply.replyToUserId && reply.replyToUserId !== BOT_ID ? 'answer' : undefined;
}

/** Whether a post is a reply to `rootId`, directly or down its chain of loaded replies. */
function repliesTo(reply: TweetMeta, rootId: string | undefined): boolean {
  const seen = new Set<string>([reply.id]);
  let parent = reply.replyToId;
  while (parent && !seen.has(parent)) {
    if (parent === rootId) return true;
    seen.add(parent);
    parent = getTweet(parent)?.replyToId;
  }
  return false;
}

const count = (n: number) => n.toLocaleString('en-US');

interface Reason {
  /** Fragment after `@handle · ` on a collapsed line. */
  line: string;
  /** Standalone wording for the label line above a post, where no handle comes first. */
  label: string;
}

export default defineFeature({
  id: 'reply-triage',
  name: 'Reply triage',
  description:
    'Highlights people you follow, and filters replies from the accounts switched on below.',
  default: true,
  // The "People you follow" view ships on X's old client first; the other options work on both.
  newClient: ['highlight', 'unverified', 'newAccounts', 'fast', 'ratio', 'bot', 'filtered'],
  keywords: [
    'replies',
    'people you follow',
    'following',
    'blue check',
    'verified',
    'unverified',
    'spam',
    'bots',
    'reply guys',
    'grok bot',
  ],
  options: {
    highlight: {
      type: 'toggle',
      default: true,
      label: 'Highlight people you follow',
      description: 'And people who follow you.',
    },
    followView: {
      type: 'toggle',
      default: true,
      label: '“People you follow” view',
      description: 'A line under a post to show only replies from people you follow.',
    },
    unverified: {
      type: 'toggle',
      default: true,
      label: 'Unverified accounts',
      description: 'No blue, gold or grey check.',
    },
    newAccounts: {
      type: 'choice',
      default: '90',
      label: 'New accounts',
      // Days.
      choices: [
        { value: 'off', label: 'Off' },
        { value: '30', label: 'Under 30 days' },
        { value: '60', label: 'Under 60 days' },
        { value: '90', label: 'Under 90 days' },
        { value: '180', label: 'Under 6 months' },
        { value: '365', label: 'Under 1 year' },
      ],
      neutral: 'off',
    },
    fast: {
      type: 'toggle',
      default: true,
      label: 'Inhumanly fast replies',
      description: 'Posted sooner than anyone could have typed them.',
    },
    ratio: {
      type: 'toggle',
      default: false,
      label: 'Mass followers',
      description: 'Following over 1,000 people, and ten times more than follow them.',
    },
    bot: {
      type: 'toggle',
      default: false,
      label: '@bot requests',
      description: 'Replies that ask @bot to do something, and its answers.',
    },
    filtered: {
      type: 'choice',
      default: 'collapse',
      label: 'Filtered replies',
      description:
        'Label keeps the reply with a note. When they are hidden, a line under the post says how many.',
      choices: [
        { value: 'label', label: 'Label' },
        { value: 'collapse', label: 'Collapse' },
        { value: 'hide', label: 'Hide' },
      ],
    },
  },
  // Any filter that collapses or hides, or the "People you follow" view, can shorten the reply
  // list, so X's infinite scroll there gets paced.
  page: ({ followView, unverified, newAccounts, fast, ratio, bot, filtered }) => ({
    pace:
      followView ||
      (filtered !== 'label' && (unverified || newAccounts !== 'off' || fast || ratio || bot))
        ? ['replies']
        : [],
  }),
  // Only a post's own page, and only while something there is highlighted, labelled or folded.
  reads: ({ highlight, unverified, newAccounts, fast, ratio, bot }) =>
    highlight || unverified || newAccounts !== 'off' || fast || ratio || bot ? ['status'] : [],
  note: filteredNote('reply-triage', ['reply', 'replies']),
  run(ctx) {
    const page = xPage();
    let route: Route | undefined;
    /** Replies hidden on the current post, mounted or not, for the "N hidden" line. */
    const hidden = new Set<string>();
    /** Replies seen below the current post: X may mount them again without it to compare with. */
    const below = new Set<string>();
    /** Posts where the reader asked to see what was hidden: collapse there instead. */
    const revealed = new Set<string>();
    /** Whether the reader turned on the "People you follow" view for this post. */
    let viewOn = false;
    let view: FollowView = EMPTY_FOLLOW_VIEW;
    /** Last view state reported to the page script, so we only send on changes. */
    let lastSentView = false;
    const syncReplyView = () => {
      if (viewOn === lastSentView) return;
      lastSentView = viewOn;
      send(events.replyView, viewOn);
    };
    /** The counts shown in the open combined menu, and one of its buttons to tell if it is open. */
    let menuKey: string | undefined;
    let menuEl: HTMLElement | undefined;
    const closeOwnMenu = () => {
      if (menuEl?.isConnected) closeMenu();
      menuKey = undefined;
      menuEl = undefined;
    };
    const isViewAside = (id: string) => viewOn && view.loaded.has(id) && !view.kept.has(id);
    const hiding = () => ctx.options.filtered === 'hide' && !revealed.has(route?.id ?? '');

    /**
     * The post the route is about, wherever it is mounted: X draws it a second time, with its
     * replies, beside one of its photos while that is open. Right after a navigation the last
     * page can still be there, with the post that one was about: then there is none yet.
     */
    const focusedAll = (): HTMLElement[] => {
      if (route?.name !== 'status') return [];
      const about = route.id;
      return page.focusedAll().filter((post) => {
        const own = post
          .querySelector(ownPages)
          ?.getAttribute('href')
          ?.match(/\/status\/(\d+)/)?.[1];
        const id = own ?? page.idOf(post);
        return !id || id === about;
      });
    };
    /**
     * The copy that `el` is listed with, to tell what is above the post from what is below it. A
     * copy in another list says nothing about `el`: then there is none.
     */
    const listOf = (el: Element) => page.row(el)?.parentElement ?? undefined;
    const focused = (el: Element): HTMLElement | undefined => {
      const posts = focusedAll();
      const list = listOf(el);
      if (!list) return posts[0];
      return posts.find((post) => listOf(post) === list) ?? posts.find((post) => !listOf(post));
    };

    const refreshView = () => {
      if (!ctx.options.followView || !route || !isPostPage(route) || !route.id || !allowed(route)) {
        if (viewOn) {
          viewOn = false;
          closeOwnMenu();
          syncReplyView();
        }
        view = EMPTY_FOLLOW_VIEW;
        return;
      }
      const root = getTweet(route.id);
      const author = root?.handle ?? route.user ?? '';
      view = computeFollowView(route.id, author, root?.authorId, viewer(), below);
    };

    /** The one line under the focused post: follow view, hidden-replies count, or both. */
    const summarize = () => {
      const hiddenCount = hiding() ? hidden.size : 0;
      const followed = ctx.options.followView ? view.followed : 0;
      const nextKey =
        !viewOn && followed > 0 && hiddenCount > 0 ? `${followed}:${hiddenCount}` : undefined;
      if (menuKey !== undefined && menuKey !== nextKey) closeOwnMenu();
      let text: string | undefined;
      if (viewOn) {
        text = `People you follow · ${count(view.followed)} of ${count(view.loaded.size)} loaded · show all`;
      } else if (followed > 0 && hiddenCount > 0) {
        text = `People you follow · ${count(followed)} · ${count(hiddenCount)} ${hiddenCount === 1 ? 'reply' : 'replies'} hidden ▾`;
      } else if (followed > 0) {
        text = `People you follow · ${count(followed)}`;
      } else if (hiddenCount > 0) {
        text = `${count(hiddenCount)} ${hiddenCount === 1 ? 'reply' : 'replies'} hidden · show`;
      }
      // On every copy of the post: the one beside an open photo goes when the photo closes, and
      // nothing mounts then to draw the line again on the one underneath.
      const posts = text ? focusedAll() : [];
      for (const el of document.querySelectorAll<HTMLElement>('[data-eleven-summary]')) {
        if (!posts.includes(el)) {
          delete el.dataset.elevenSummary;
          delete el.dataset.elevenFollowView;
        }
      }
      for (const post of text ? posts : []) {
        if (post.dataset.elevenSummary !== text) post.dataset.elevenSummary = text;
        if (viewOn) post.dataset.elevenFollowView = '';
        else delete post.dataset.elevenFollowView;
      }
    };

    // The most telling reason first: it is the one the collapsed line or label line shows.
    const reasonToCollapse = (reply: TweetMeta): Reason | undefined => {
      const seconds = ctx.options.fast ? fastReply(reply) : undefined;
      if (seconds !== undefined) {
        return { line: `replied in ${seconds}s`, label: `fast reply · ${seconds}s` };
      }
      if (ctx.options.ratio && lopsidedFollows(reply.authorFollowing, reply.authorFollowers)) {
        const followers = reply.authorFollowers ?? 0;
        const tail = `follows ${count(reply.authorFollowing ?? 0)}, ${count(followers)} ${followers === 1 ? 'follower' : 'followers'}`;
        return { line: tail, label: `account ${tail}` };
      }
      const maxAge = Number(ctx.options.newAccounts) * DAY;
      if (maxAge && reply.authorCreatedAt && Date.now() - reply.authorCreatedAt < maxAge) {
        const age = accountAge(reply.authorCreatedAt);
        return { line: age, label: `account is ${age}` };
      }
      const unverified = reply.blueVerified === false && reply.orgVerified === false;
      if (ctx.options.unverified && unverified) {
        return { line: 'unverified', label: 'unverified account' };
      }
      return undefined;
    };

    /** Whether a reply is highlighted, or why it is filtered. Neither leaves it alone. */
    const judge = (reply: TweetMeta): { highlight?: true; reason?: Reason } => {
      // An ad among the replies stays as X shows it.
      if (reply.promoted) return {};
      const handle = reply.handle.toLowerCase();
      const author = (getTweet(route?.id ?? '')?.handle ?? route?.user ?? '').toLowerCase();
      // An exchange with @bot is noise wherever it happens, under @bot's own posts too: there
      // its answers aren't the author's thread, and don't make a request part of the conversation.
      const exchange = ctx.options.bot ? botRequest(reply) : undefined;
      const botThread = !!exchange && getTweet(route?.id ?? '')?.authorId === BOT_ID;
      // Your replies and the author's own thread are context, never noise.
      if (handle === viewer() || (handle === author && !botThread)) return {};
      // Following @bot doesn't make its answers to other people worth reading, so for those it
      // doesn't matter who follows whom. For every other rule a follow either way spares the
      // reply, and so does not knowing: X didn't say, and it may be someone the reader follows.
      if (exchange !== 'answer') {
        if (reply.following || reply.followedBy) return { highlight: true };
        if (reply.following === undefined || reply.followedBy === undefined) return {};
      }
      // While the "People you follow" view is on, replies on the path between the post and a kept
      // reply are exempt from reply triage's own filters, like replies the author answered.
      if (viewOn && view.kept.has(reply.id)) return {};
      const reason = exchange
        ? exchange === 'request'
          ? { line: 'asked @bot', label: '@bot request' }
          : { line: 'answered a request', label: 'answer to a @bot request' }
        : reasonToCollapse(reply);
      if (!reason) return {};
      // Someone the author (or you) answered is part of the conversation, as is everything
      // above that answer in its chain.
      const insiders = new Set([!botThread && author, viewer()].filter((h): h is string => !!h));
      return answeredBy(reply.id, insiders) ? {} : { reason };
    };

    /**
     * Evaluates post `id` on a post's page: returns its highlight/filter verdict when it is a
     * reply below the focused post, `'keep'` when DOM position couldn't be told yet, or
     * `undefined` to leave it alone. Shared by `check(el)` and the data-only judge.
     */
    const evaluate = (
      id: string | undefined,
      el?: HTMLElement,
    ): { reply: TweetMeta; highlight?: true; reason?: Reason } | 'keep' | undefined => {
      if (route?.name !== 'status' || !allowed(route)) return undefined;
      const reply = id ? getTweet(id) : undefined;
      if (!id || !reply || id === route.id || reply.promoted) return undefined;

      // Only replies below the focused post; the thread above it is context. X unmounts the
      // focused post once it is far above, so the reply chain is asked first.
      if (!below.has(id)) {
        if (el) {
          const post = focused(el);
          const follows =
            !!post && !!(post.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING);
          if (!follows && !repliesTo(reply, route.id)) {
            // Without the focused post there is no telling, so what was decided stands.
            return post ? undefined : 'keep';
          }
          below.add(id);
        } else if (!repliesTo(reply, route.id)) {
          return undefined;
        }
      }

      return { reply, ...judge(reply) };
    };

    /** Records a reply mounted below the focused post so `computeFollowView` sees detached ones. */
    const noteBelow = (el: HTMLElement): boolean => {
      if (route?.name !== 'status' || !allowed(route)) return false;
      const id = page.idOf(el);
      if (!id || id === route.id || below.has(id)) return false;
      const reply = getTweet(id);
      if (!reply || reply.promoted) return false;
      const post = focused(el);
      const follows =
        !!post && !!(post.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING);
      if (!follows && !repliesTo(reply, route.id)) return false;
      below.add(id);
      return true;
    };

    const check = (el: HTMLElement) => {
      const id = page.idOf(el);
      const clear = () => {
        if (id) hidden.delete(id);
        delete el.dataset.elevenHighlight;
        release(el, 'reply-triage');
      };
      const result = evaluate(id, el);
      if (result === 'keep') return;
      clear();
      if (!result || !id) {
        clearAside(el, 'reply-triage');
        return;
      }
      if (result.highlight && ctx.options.highlight) el.dataset.elevenHighlight = '';
      if (result.reason) {
        // A reply the reader already opened stays open, so it isn't one of the hidden ones.
        const treatment =
          ctx.options.filtered === 'label'
            ? 'label'
            : hiding() && !isShown(id)
              ? 'hide'
              : 'collapse';
        const label =
          treatment === 'label'
            ? result.reason.label
            : `@${result.reply.handle} · ${result.reason.line} · show`;
        if (treat(el, 'reply-triage', treatment, label, id) && treatment === 'hide') hidden.add(id);
      }
      if (isViewAside(id)) setAside(el, 'reply-triage', id);
      else clearAside(el, 'reply-triage');
    };
    const checkAll = () => {
      const posts = [...document.querySelectorAll<HTMLElement>(page.post)];
      if (ctx.options.followView) {
        for (const el of posts) noteBelow(el);
        refreshView();
      }
      for (const el of posts) check(el);
      // Hidden replies that aren't on the page now go by the same facts.
      for (const id of hidden) {
        const reply = getTweet(id);
        if (!reply || !judge(reply).reason) hidden.delete(id);
      }
      summarize();
    };
    const allowed = filterable(ctx, checkAll);
    const viewer = followViewer(ctx, checkAll);
    const stopJudging =
      ctx.options.filtered === 'label'
        ? () => {}
        : registerJudge('reply-triage', (id) => {
            const result = evaluate(id);
            return typeof result === 'object' && Boolean(result.reason);
          });
    ctx.signal.addEventListener('abort', stopJudging, { once: true });

    const turnView = (on: boolean) => {
      if (on) {
        if (!ctx.options.followView) return;
        for (const el of document.querySelectorAll<HTMLElement>(page.post)) noteBelow(el);
        refreshView();
        if (view.followed === 0) {
          summarize();
          return;
        }
        // Tell the page script before hiding replies, so X's immediate next-page load is held.
        viewOn = true;
        syncReplyView();
        checkAll();
        return;
      }
      viewOn = false;
      checkAll();
      syncReplyView();
    };
    const revealHidden = () => {
      if (!route?.id) return;
      revealed.add(route.id);
      hidden.clear();
      checkAll();
    };

    // Clicking the summary line toggles the follow view or reveals hidden replies as collapsed
    // lines; when both are offered together, a small menu offers both actions. The line is the
    // ::after of the element with the text, so a click on it has that element as its target; so
    // has one on the padding the element has on the new client, above the line.
    document.addEventListener(
      'click',
      (event) => {
        const target = event.target as HTMLElement | null;
        if (!target?.dataset?.elevenSummary || !route?.id) return;
        const content = target.lastElementChild?.getBoundingClientRect().bottom ?? 0;
        const padding = Number.parseFloat(getComputedStyle(target).paddingBottom) || 0;
        if (event.clientY < Math.floor(content + padding)) return;
        event.preventDefault();
        event.stopPropagation();
        if (viewOn) {
          turnView(false);
          return;
        }
        const hiddenCount = hiding() ? hidden.size : 0;
        const followed = ctx.options.followView ? view.followed : 0;
        if (followed > 0 && hiddenCount > 0) {
          const followBtn = h(
            'button',
            {
              type: 'button',
              onclick: () => {
                closeOwnMenu();
                turnView(true);
              },
            },
            `People you follow · ${count(followed)}`,
          );
          const revealBtn = h(
            'button',
            {
              type: 'button',
              onclick: () => {
                closeOwnMenu();
                revealHidden();
              },
            },
            `Show ${count(hiddenCount)} hidden ${hiddenCount === 1 ? 'reply' : 'replies'}`,
          );
          menuKey = `${followed}:${hiddenCount}`;
          menuEl = followBtn;
          openMenu('Replies', { x: event.clientX, y: event.clientY }, [followBtn, revealBtn], true);
          return;
        }
        if (followed > 0) turnView(true);
        else if (hiddenCount > 0) revealHidden();
      },
      { capture: true, signal: ctx.signal },
    );

    const stopListening = onShown((id) => {
      hidden.delete(id);
      summarize();
    });
    ctx.onRoute((next) => {
      if (!route || next.id !== route.id || next.name !== route.name) {
        hidden.clear();
        below.clear();
        viewOn = false;
        view = EMPTY_FOLLOW_VIEW;
        closeOwnMenu();
        syncReplyView();
      }
      route = next;
      checkAll();
    });
    ctx.onData(checkAll);
    ctx.watch(page.post, (el) => {
      if (ctx.options.followView && noteBelow(el)) refreshView();
      check(el);
      summarize();
    });
    // It comes back as a new element, without the line, and says which posts are below it.
    ctx.watch(page.focusedPost, checkAll);
    return () => {
      viewOn = false;
      view = EMPTY_FOLLOW_VIEW;
      syncReplyView();
      stopJudging();
      stopListening();
      closeOwnMenu();
      for (const el of document.querySelectorAll<HTMLElement>(
        '[data-eleven-aside="reply-triage"]',
      )) {
        clearAside(el, 'reply-triage');
      }
      for (const el of document.querySelectorAll<HTMLElement>('[data-eleven-summary]')) {
        delete el.dataset.elevenSummary;
        delete el.dataset.elevenFollowView;
      }
      releaseAll('reply-triage');
      for (const el of document.querySelectorAll<HTMLElement>('[data-eleven-highlight]')) {
        delete el.dataset.elevenHighlight;
      }
    };
  },
});
