import { registerJudge, release, releaseAll, treat } from '../../core/collapse.ts';
import { watch } from '../../core/dom.ts';
import { defineFeature } from '../../core/feature.ts';
import type { Route } from '../../core/route.ts';
import { filteredNote } from '../../core/stats.ts';
import { getTweet, type TweetMeta } from '../../core/tweets.ts';
import {
  type CompiledWords,
  cleanPostText,
  formatWordEntry,
  getCompiledWords,
  hasActiveWords,
  matchWords,
  onWordsChanged,
} from '../../core/words.ts';
import { xPage } from '../../x/page.ts';
import { filterable, followViewer } from '../../x/surface.ts';

const MAX_CACHE = 5000;
/** A post's own page (with or without a photo/video lightbox), not its quotes/reposts sub-pages. */
const postPage = /^\/\w+\/status\/\d+\/?(?:(?:photo|video)\/\d+\/?)?$/;
/** A list's own timeline, not its members/followers/info sub-pages. */
const listPage = /^\/i\/lists\/\d+\/?$/;

/** Whether a post is a reply to `rootId`, directly or down its chain of loaded replies. */
function repliesTo(reply: TweetMeta, rootId: string | undefined): boolean {
  let parent = reply.replyToId;
  for (let depth = 0; parent && depth < 100; depth++) {
    if (parent === rootId) return true;
    parent = getTweet(parent)?.replyToId;
  }
  return false;
}

/** Matches a post's own text, then the text of the post it quotes (when X sent it). */
function matchPost(
  compiled: CompiledWords,
  tweet: TweetMeta,
  quoted: TweetMeta | undefined,
): string | undefined {
  return (
    matchWords(compiled, cleanPostText(tweet.text)) ??
    (quoted ? matchWords(compiled, cleanPostText(quoted.text)) : undefined)
  );
}

/** Releases `el` only when this feature actually treated it, avoiding redundant regroups. */
function releaseOwn(el: HTMLElement) {
  const { elevenCollapsed, elevenHidden, elevenLabelled } = el.dataset;
  if (elevenCollapsed === 'words' || elevenHidden === 'words' || elevenLabelled === 'words') {
    release(el, 'words');
  }
}

export default defineFeature({
  id: 'words',
  name: 'Word filters',
  description: 'Posts and replies whose text matches a word, phrase or pattern you choose.',
  default: true,
  newClient: true,
  keywords: [
    'mute',
    'muted words',
    'keyword',
    'phrase',
    'pattern',
    'regex',
    'regular expression',
    'filter',
  ],
  options: {
    filtered: {
      type: 'choice',
      default: 'collapse',
      label: 'Matching posts',
      description:
        'Label leaves the post with a note. Collapse leaves a one-line “show” for each. Hide removes them.',
      choices: [
        { value: 'label', label: 'Label' },
        { value: 'collapse', label: 'Collapse' },
        { value: 'hide', label: 'Hide' },
      ],
    },
  },
  // Only pace when at least one entry can match and shorten the page.
  page: ({ filtered }) => ({
    pace: filtered !== 'label' && hasActiveWords() ? ['timeline', 'replies'] : [],
  }),
  note: filteredNote('words', ['post', 'posts']),
  run(ctx) {
    const page = xPage();
    let route: Route | undefined;
    /** Active controller while at least one entry can match; undefined when the list is idle. */
    let active: AbortController | undefined;
    let allowed: (route: Route | undefined) => boolean = () => false;
    let viewer: () => string | undefined = () => undefined;
    let stopJudging = () => {};

    interface Cached {
      text: string;
      quotedText: string | undefined;
      hit: string | undefined;
    }
    let cacheVersion = -1;
    const cache = new Map<string, Cached>();

    /** Judges a post at most once per list version (re-judging only if fuller text arrived). */
    const hitFor = (tweet: TweetMeta): string | undefined => {
      const compiled = getCompiledWords();
      if (!compiled.active) return undefined;
      if (cacheVersion !== compiled.version) {
        cache.clear();
        cacheVersion = compiled.version;
      }
      const quoted = tweet.quoteOf ? getTweet(tweet.quoteOf) : undefined;
      const quotedText = quoted?.text;
      const seen = cache.get(tweet.id);
      if (seen && seen.text === tweet.text && seen.quotedText === quotedText) return seen.hit;
      const hit = matchPost(compiled, tweet, quoted);
      if (cache.size >= MAX_CACHE) cache.clear();
      cache.set(tweet.id, { text: tweet.text, quotedText, hit });
      return hit;
    };

    /**
     * Data-only verdict for post `id` on the current route. Shared by `check(el)` and
     * `registerJudge` so DOM treatment and Markdown reply filtering always agree.
     */
    const evaluate = (id: string | undefined): { tweet: TweetMeta; entry: string } | undefined => {
      if (!active || !hasActiveWords() || !route) return undefined;
      const onSurface =
        route.name === 'home' ||
        (route.name === 'list' && listPage.test(route.path)) ||
        (route.name === 'status' && postPage.test(route.path));
      if (!onSurface || !allowed(route)) return undefined;
      const tweet = id ? getTweet(id) : undefined;
      if (!id || !tweet || tweet.promoted) return undefined;

      // Unknown viewer is never a reason to fold (would catch the reader's own posts before the
      // menu renders). Signed out, nothing is filtered.
      const me = viewer();
      const handle = tweet.handle.toLowerCase();
      if (!me || handle === me) return undefined;

      if (route.name === 'status') {
        if (id === route.id) return undefined;
        // The focused post's author's own thread is part of what the reader opened.
        const author = (getTweet(route.id ?? '')?.handle ?? route.user ?? '').toLowerCase();
        if (!author || handle === author) return undefined;
        // Require positive evidence from X's reply links that this is a reply under the post.
        if (!repliesTo(tweet, route.id)) return undefined;
      }

      const entry = hitFor(tweet);
      return entry ? { tweet, entry } : undefined;
    };

    const check = (el: HTMLElement) => {
      const id = page.idOf(el);
      const hit = evaluate(id);
      if (!id || !hit) return releaseOwn(el);
      const reason = `matches “${formatWordEntry(hit.entry)}”`;
      const label =
        ctx.options.filtered === 'label' ? reason : `@${hit.tweet.handle} · ${reason} · show`;
      treat(el, 'words', ctx.options.filtered, label, id);
    };
    const checkAll = () => {
      if (!active) return;
      for (const el of document.querySelectorAll<HTMLElement>(page.post)) check(el);
    };

    const startActive = () => {
      if (active || ctx.signal.aborted) return;
      const controller = new AbortController();
      active = controller;
      const sub = {
        signal: controller.signal,
        watch: (selector: string, callback: (el: HTMLElement) => void) =>
          watch(selector, callback, controller.signal),
      };
      allowed = filterable(sub, checkAll);
      viewer = followViewer(sub, checkAll);
      stopJudging =
        ctx.options.filtered === 'label'
          ? () => {}
          : registerJudge('words', (id) => Boolean(evaluate(id)));
      sub.watch(page.post, check);
    };

    const stopActive = (clear: boolean) => {
      if (!active) return;
      active.abort();
      active = undefined;
      allowed = () => false;
      viewer = () => undefined;
      stopJudging();
      stopJudging = () => {};
      cache.clear();
      if (clear) releaseAll('words');
    };

    const sync = () => {
      if (hasActiveWords()) {
        if (!active) startActive();
        else checkAll();
      } else {
        stopActive(true);
      }
    };

    ctx.onRoute((next) => {
      route = next;
      if (active) checkAll();
    });
    ctx.onData(() => {
      if (active) checkAll();
    });
    const stopWords = onWordsChanged(sync);
    sync();

    return () => {
      stopWords();
      stopActive(true);
    };
  },
});
