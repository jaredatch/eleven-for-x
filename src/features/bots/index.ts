import { registerJudge, release, releaseAll, treat } from '../../core/collapse.ts';
import { defineFeature } from '../../core/feature.ts';
import { accountsIn, type Feed, LISTS_KEY } from '../../core/lists.ts';
import type { Route } from '../../core/route.ts';
import { loadStats, monthOf, statsLine } from '../../core/stats.ts';
import { getTweet, type TweetMeta } from '../../core/tweets.ts';
import { xPage } from '../../x/page.ts';
import { filterable, followViewer } from '../../x/surface.ts';

/** The stored feed, kept across restarts so changing an option doesn't wait on storage. */
let feed: Feed | undefined;

/**
 * How the collapsed line words each reason code in the feed. A code this version doesn't know
 * (from a newer feed) reads as plain "flagged".
 */
const reasons: Record<string, string> = {
  spam: 'flagged as spam',
  ai: 'flagged as AI slop',
};

/** Standalone wording for the label strip above a post, where no handle comes first. */
const labelReasons: Record<string, string> = {
  spam: 'account flagged as spam',
  ai: 'account flagged as AI slop',
};

/**
 * Posts the reader went looking for, and people they chose to follow, are never filtered. Nor is
 * someone they may follow, when X didn't say, or an ad.
 */
function exempt(tweet: TweetMeta, route: Route | undefined, viewer?: string): boolean {
  const handle = tweet.handle.toLowerCase();
  return (
    tweet.promoted ||
    tweet.following !== false ||
    handle === viewer ||
    route?.name === 'bookmarks' ||
    (route?.name === 'status' && route.id === tweet.id) ||
    (route?.name === 'profile' && route.user?.toLowerCase() === handle)
  );
}

export default defineFeature({
  id: 'bots',
  name: 'Bots and AI slop',
  description: 'Posts from accounts flagged for spam or AI-written replies.',
  default: true,
  newClient: true,
  keywords: [
    'spam',
    'bot',
    'ai',
    'slop',
    'block list',
    'blocklist',
    'clankwall',
    'levelsio',
    'filter',
  ],
  options: {
    strictness: {
      type: 'choice',
      default: 'standard',
      label: 'Accounts to filter',
      description:
        'Compiled from Clankwall and Blocked for AI Reply. Standard takes accounts Clankwall flagged repeatedly and accounts Blocked for AI Reply lists as confirmed or likely. Everything adds accounts Clankwall flagged only once or twice.',
      links: {
        Clankwall: 'https://clankwall.vogel.dev',
        'Blocked for AI Reply': 'https://blockedforaireply.levels.io',
      },
      choices: [
        { value: 'standard', label: 'Standard' },
        { value: 'everything', label: 'Everything' },
      ],
    },
    filtered: {
      type: 'choice',
      default: 'collapse',
      label: 'Flagged posts',
      description:
        'Label leaves the post with a note. Collapse leaves a one-line “show” for each. Hide removes them.',
      choices: [
        { value: 'label', label: 'Label' },
        { value: 'collapse', label: 'Collapse' },
        { value: 'hide', label: 'Hide' },
      ],
    },
  },
  // Flagged accounts turn up everywhere, and a search can be nothing but them: collapsed or
  // hidden posts shorten the page, so X's infinite scroll is paced on all three. Labelling leaves
  // the page its full height and needs no pacing.
  page: ({ filtered }) => ({
    pace: filtered === 'label' ? [] : ['replies', 'timeline', 'search'],
  }),
  // Flagged accounts are judged wherever posts may be filtered, labelled or folded.
  reads: () => ['home', 'list', 'profile', 'search', 'status'],
  async note() {
    const data = await chrome.storage.local.get(LISTS_KEY);
    if (!data[LISTS_KEY]) return 'The list hasn’t downloaded yet.';
    const line = statsLine(await loadStats(), 'bots', ['post', 'posts'], monthOf(new Date()));
    return line ?? 'No posts filtered yet.';
  },
  run(ctx) {
    const page = xPage();
    let route: Route | undefined;
    let flagged = accountsIn(feed, ctx.options.strictness);

    /** The post and reason when this feature folds `id` on the current page. */
    const verdict = (id: string | undefined): { tweet: TweetMeta; reason: string } | undefined => {
      // A repost shows the original post, so this is the account whose words they are:
      // reposts of a flagged account are filtered, a real person quoting one is not.
      const tweet = id ? getTweet(id) : undefined;
      const reason = tweet && flagged.get(tweet.authorId);
      if (!tweet || !reason || !allowed(route) || exempt(tweet, route, viewer())) return undefined;
      return { tweet, reason };
    };

    const check = (el: HTMLElement) => {
      const id = page.idOf(el);
      const hit = verdict(id);
      if (!id || !hit) return release(el, 'bots');
      const label =
        ctx.options.filtered === 'label'
          ? (labelReasons[hit.reason] ?? 'flagged account')
          : `@${hit.tweet.handle} · ${reasons[hit.reason] ?? 'flagged'} · show`;
      treat(el, 'bots', ctx.options.filtered, label, id);
    };
    const checkAll = () => {
      for (const el of document.querySelectorAll<HTMLElement>(page.post)) check(el);
    };
    const allowed = filterable(ctx, checkAll);
    const viewer = followViewer(ctx, checkAll);
    const stopJudging =
      ctx.options.filtered === 'label'
        ? () => {}
        : registerJudge('bots', (id) => Boolean(verdict(id)));
    ctx.signal.addEventListener('abort', stopJudging, { once: true });

    const use = (next: Feed | undefined) => {
      if (ctx.signal.aborted) return;
      feed = next;
      flagged = accountsIn(feed, ctx.options.strictness);
      checkAll();
    };
    chrome.storage.local.get(LISTS_KEY).then((data) => use(data[LISTS_KEY] as Feed | undefined));
    const stored = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
      if (area === 'local' && LISTS_KEY in changes) use(changes[LISTS_KEY]?.newValue as Feed);
    };
    chrome.storage.onChanged.addListener(stored);
    // The background downloads the list if its copy is over a day old.
    chrome.runtime.sendMessage({ type: 'lists-check' }).catch(() => {});

    ctx.onRoute((next) => {
      route = next;
      checkAll();
    });
    ctx.onData(checkAll);
    ctx.watch(page.post, check);
    return () => {
      stopJudging();
      chrome.storage.onChanged.removeListener(stored);
      releaseAll('bots');
    };
  },
});
