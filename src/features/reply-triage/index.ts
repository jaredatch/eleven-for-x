import { release, releaseAll, treat } from '../../core/collapse.ts';
import { tweetIdOf } from '../../core/dom.ts';
import { defineFeature } from '../../core/feature.ts';
import type { Route } from '../../core/route.ts';
import { filteredNote } from '../../core/stats.ts';
import { answeredBy, getTweet, snowflakeTime, type TweetMeta } from '../../core/tweets.ts';
import { accountAge, lopsidedFollows } from '../../core/users.ts';
import { sel, viewerHandle } from '../../x/selectors.ts';

const DAY = 24 * 60 * 60 * 1000;
/** The post a status page is about: X focuses it. */
const focusedCell = `${sel.tweet}[tabindex="-1"]`;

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
  let parent = reply.replyToId;
  for (let depth = 0; parent && depth < 100; depth++) {
    if (parent === rootId) return true;
    parent = getTweet(parent)?.replyToId;
  }
  return false;
}

const count = (n: number) => n.toLocaleString('en-US');

export default defineFeature({
  id: 'reply-triage',
  name: 'Reply triage',
  description:
    'Highlights people you follow, and filters replies from the accounts switched on below.',
  default: true,
  keywords: [
    'replies',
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
      description: 'When they are hidden, a line under the post says how many.',
      choices: [
        { value: 'collapse', label: 'Collapse' },
        { value: 'hide', label: 'Hide' },
      ],
    },
  },
  // Any filter shortens the reply list, so X's infinite scroll there gets paced.
  page: ({ unverified, newAccounts, fast, ratio, bot }) => ({
    pace: unverified || newAccounts !== 'off' || fast || ratio || bot ? ['replies'] : [],
  }),
  note: filteredNote('reply-triage', ['reply', 'replies']),
  run(ctx) {
    let route: Route | undefined;
    /** Replies hidden on the current post, for the "N hidden" line. */
    const hidden = new Set<string>();
    /** Posts where the reader asked to see what was hidden: collapse there instead. */
    const revealed = new Set<string>();
    const hiding = () => ctx.options.filtered === 'hide' && !revealed.has(route?.id ?? '');

    /** The "N replies hidden · show" line under the focused post. */
    const summarize = () => {
      for (const el of document.querySelectorAll<HTMLElement>('[data-eleven-summary]')) {
        if (!hidden.size || !hiding() || !el.querySelector(focusedCell)) {
          delete el.dataset.elevenSummary;
        }
      }
      if (!hidden.size || !hiding()) return;
      const cell = document.querySelector(focusedCell)?.closest<HTMLElement>(sel.cell);
      if (cell) {
        const n = hidden.size;
        cell.dataset.elevenSummary = `${n} ${n === 1 ? 'reply' : 'replies'} hidden · show`;
      }
    };

    // The most telling reason first: it is the one the collapsed line shows.
    const reasonToCollapse = (reply: TweetMeta): string | undefined => {
      const seconds = ctx.options.fast ? fastReply(reply) : undefined;
      if (seconds !== undefined) return `replied in ${seconds}s`;
      if (ctx.options.ratio && lopsidedFollows(reply.authorFollowing, reply.authorFollowers)) {
        const followers = reply.authorFollowers ?? 0;
        return `follows ${count(reply.authorFollowing ?? 0)}, ${count(followers)} ${followers === 1 ? 'follower' : 'followers'}`;
      }
      const maxAge = Number(ctx.options.newAccounts) * DAY;
      if (maxAge && reply.authorCreatedAt && Date.now() - reply.authorCreatedAt < maxAge) {
        return accountAge(reply.authorCreatedAt);
      }
      const unverified = reply.blueVerified === false && reply.orgVerified === false;
      if (ctx.options.unverified && unverified) return 'unverified';
      return undefined;
    };

    const check = (cell: HTMLElement) => {
      const article = cell.querySelector(sel.tweet);
      const id = article && tweetIdOf(article);
      const reply = id ? getTweet(id) : undefined;
      const clear = () => {
        if (id) hidden.delete(id);
        delete cell.dataset.elevenHighlight;
        release(cell, 'reply-triage');
      };
      if (route?.name !== 'status' || !id || !reply || id === route.id) return clear();
      // An ad among the replies stays as X shows it.
      if (reply.promoted) return clear();

      // Only replies below the focused post; the thread above it is context. X unmounts the
      // focused post once it is far above, so the reply chain is asked first.
      const focused = document.querySelector(focusedCell)?.closest(sel.cell);
      const below =
        repliesTo(reply, route.id) ||
        (!!focused && !!(focused.compareDocumentPosition(cell) & Node.DOCUMENT_POSITION_FOLLOWING));
      if (!below) return;

      const handle = reply.handle.toLowerCase();
      const author = (getTweet(route.id ?? '')?.handle ?? route.user ?? '').toLowerCase();
      clear();
      // An exchange with @bot is noise wherever it happens, under @bot's own posts too: there
      // its answers aren't the author's thread, and don't make a request part of the conversation.
      const exchange = ctx.options.bot ? botRequest(reply) : undefined;
      const botThread = !!exchange && getTweet(route.id ?? '')?.authorId === BOT_ID;
      // Your replies and the author's own thread are context, never noise.
      if (handle === viewerHandle() || (handle === author && !botThread)) return;
      // Following @bot doesn't make its answers to other people worth reading, so for those it
      // doesn't matter who follows whom. For every other rule a follow either way spares the
      // reply, and so does not knowing: X didn't say, and it may be someone the reader follows.
      if (exchange !== 'answer') {
        if (reply.following || reply.followedBy) {
          if (ctx.options.highlight) cell.dataset.elevenHighlight = '';
          return;
        }
        if (reply.following === undefined || reply.followedBy === undefined) return;
      }
      const reason = exchange
        ? exchange === 'request'
          ? 'asked @bot'
          : 'answered a request'
        : reasonToCollapse(reply);
      if (!reason) return;
      // Someone the author (or you) answered is part of the conversation, as is everything
      // above that answer in its chain.
      const insiders = new Set(
        [!botThread && author, viewerHandle()].filter((h): h is string => !!h),
      );
      if (answeredBy(id, insiders)) return;
      const treatment = hiding() ? 'hide' : 'collapse';
      const label = `@${reply.handle} · ${reason} · show`;
      if (treat(cell, 'reply-triage', treatment, label, id) && treatment === 'hide') hidden.add(id);
    };
    const checkAll = () => {
      for (const cell of document.querySelectorAll<HTMLElement>(sel.cell)) check(cell);
      summarize();
    };

    // Clicking the summary line (the cell itself, not the post inside it) reveals this post's
    // hidden replies as collapsed lines.
    document.addEventListener(
      'click',
      (event) => {
        const target = event.target as HTMLElement | null;
        if (!target?.dataset?.elevenSummary || !route?.id) return;
        event.preventDefault();
        event.stopPropagation();
        revealed.add(route.id);
        hidden.clear();
        checkAll();
      },
      { capture: true, signal: ctx.signal },
    );

    ctx.onRoute((next) => {
      route = next;
      hidden.clear();
      checkAll();
    });
    ctx.onData(checkAll);
    ctx.watch(sel.cell, (cell) => {
      check(cell);
      summarize();
    });
    return () => {
      for (const el of document.querySelectorAll<HTMLElement>('[data-eleven-summary]')) {
        delete el.dataset.elevenSummary;
      }
      releaseAll('reply-triage');
      for (const cell of document.querySelectorAll<HTMLElement>('[data-eleven-highlight]')) {
        delete cell.dataset.elevenHighlight;
      }
    };
  },
});
