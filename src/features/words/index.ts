import { registerJudge, release, releaseAll, treat } from '../../core/collapse.ts';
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

/** Links in the focused post to pages about itself. A post quoted in it has none. */
const ownPages = 'a[href$="/analytics"], a[href$="/quotes"]';
const MAX_CACHE = 5000;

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
    matchWords(compiled, cleanPostText(tweet.text, Boolean(tweet.replyToId))) ??
    (quoted
      ? matchWords(compiled, cleanPostText(quoted.text, Boolean(quoted.replyToId)))
      : undefined)
  );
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
    /** Replies seen below the current post: X may mount them again without it to compare with. */
    const below = new Set<string>();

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

    const focused = (): HTMLElement | undefined => {
      const post = page.focused();
      if (!post || route?.name !== 'status') return undefined;
      const own = post
        .querySelector(ownPages)
        ?.getAttribute('href')
        ?.match(/\/status\/(\d+)/)?.[1];
      const id = own ?? page.idOf(post);
      return id && id !== route.id ? undefined : post;
    };

    /**
     * Evaluates post `id` on the current route: returns its match, `'keep'` when DOM position on
     * a status page couldn't be told yet, or `undefined` to leave it alone. Shared by `check(el)`
     * and the data-only judge.
     */
    const evaluate = (
      id: string | undefined,
      el?: HTMLElement,
    ): { tweet: TweetMeta; entry: string } | 'keep' | undefined => {
      if (!hasActiveWords() || !route) return undefined;
      const onSurface = route.name === 'home' || route.name === 'list' || route.name === 'status';
      if (!onSurface || !allowed(route)) return undefined;
      const tweet = id ? getTweet(id) : undefined;
      if (!id || !tweet || tweet.promoted) return undefined;
      if (tweet.handle.toLowerCase() === viewer()) return undefined;

      if (route.name === 'status') {
        if (id === route.id) return undefined;
        // Only replies below the focused post; the thread above it is context.
        if (!below.has(id)) {
          if (el) {
            const post = focused();
            const follows =
              !!post && !!(post.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING);
            if (!follows && !repliesTo(tweet, route.id)) {
              return post ? undefined : 'keep';
            }
            below.add(id);
          } else if (!repliesTo(tweet, route.id)) {
            return undefined;
          }
        }
      }

      const entry = hitFor(tweet);
      return entry ? { tweet, entry } : undefined;
    };

    const check = (el: HTMLElement) => {
      const id = page.idOf(el);
      const hit = evaluate(id, el);
      if (hit === 'keep') return;
      if (!id || !hit) return release(el, 'words');
      const reason = `matches “${formatWordEntry(hit.entry)}”`;
      const label =
        ctx.options.filtered === 'label' ? reason : `@${hit.tweet.handle} · ${reason} · show`;
      treat(el, 'words', ctx.options.filtered, label, id);
    };
    const checkAll = () => {
      for (const el of document.querySelectorAll<HTMLElement>(page.post)) check(el);
    };
    const allowed = filterable(ctx, checkAll);
    const viewer = followViewer(ctx, checkAll);
    const stopJudging =
      ctx.options.filtered === 'label'
        ? () => {}
        : registerJudge('words', (id) => typeof evaluate(id) === 'object');
    ctx.signal.addEventListener('abort', stopJudging, { once: true });

    const stopWords = onWordsChanged(checkAll);
    ctx.onRoute((next) => {
      if (!route || next.id !== route.id || next.name !== route.name) below.clear();
      route = next;
      checkAll();
    });
    ctx.onData(checkAll);
    ctx.watch(page.post, check);
    ctx.watch(page.focusedPost, checkAll);
    return () => {
      stopJudging();
      stopWords();
      releaseAll('words');
    };
  },
});
