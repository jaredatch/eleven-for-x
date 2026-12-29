import { tweetIdOf } from '../../core/dom.ts';
import { defineFeature } from '../../core/feature.ts';
import { getTweet } from '../../core/tweets.ts';
import { sel } from '../../x/selectors.ts';

/** Our own line icons (not X's artwork), 24×24, drawn in currentColor. */
const icon = (paths: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round">${paths}</svg>`;

const icons = {
  replies: icon('<path d="M4 5.5h16v11H10l-5 4v-4H4z"/>'),
  reposts: icon(
    '<path d="M5 11V8a2 2 0 0 1 2-2h11m0 0-3-3m3 3-3 3"/><path d="M19 13v3a2 2 0 0 1-2 2H6m0 0 3 3m-3-3 3-3"/>',
  ),
  likes: icon(
    '<path d="M12 20s-7.5-4.6-7.5-10.2A4.3 4.3 0 0 1 12 7.2a4.3 4.3 0 0 1 7.5 2.6C19.5 15.4 12 20 12 20z"/>',
  ),
  bookmarks: icon('<path d="M6.5 3.5h11v17l-5.5-4-5.5 4z"/>'),
  views: icon('<path d="M5 20v-7M10 20V5M15 20v-9M20 20v-5"/>'),
  followers: icon(
    '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0"/><path d="M15.5 4.6a3.5 3.5 0 0 1 0 6.8M18 14.2a6.5 6.5 0 0 1 3.5 5.8"/>',
  ),
};

const compact = new Intl.NumberFormat('en', {
  notation: 'compact',
  maximumFractionDigits: 1,
  roundingMode: 'trunc',
} as Intl.NumberFormatOptions);

/** A count written the way X writes the ones beside it: 949, 1K, 1.2K, 58.1K, 1.2M. Seen live:
    X cuts the number short and never rounds it up (1,261 is "1.2K"). */
export function shortCount(n: number): string {
  return compact.format(n);
}

/** The row of buttons under a post. Its label lists the counts; the post's own media has a group
    too, with no reply button in it. */
const ACTIONS = '[role="group"]:has([data-testid="reply"])';
/** The link X draws the view count in, where it still draws one: the post a page is about. */
const ANALYTICS = 'a[href$="/analytics"]';

const visibility = [
  { value: 'show', label: 'Show' },
  { value: 'hover', label: 'On hover' },
  { value: 'hide', label: 'Hide' },
] as const;

export default defineFeature({
  id: 'metrics',
  name: 'Counts',
  description:
    'Buttons keep working; only the numbers go. Views are the other way round: X took them out of timelines, and Show puts them back.',
  default: 'options',
  keywords: ['demetricator', 'counts', 'numbers', 'views', 'likes', 'followers', 'vanity'],
  options: {
    replies: {
      type: 'choice',
      default: 'show',
      neutral: 'show',
      label: 'Replies',
      choices: visibility,
      icon: icons.replies,
    },
    reposts: {
      type: 'choice',
      default: 'show',
      neutral: 'show',
      label: 'Reposts',
      choices: visibility,
      icon: icons.reposts,
    },
    likes: {
      type: 'choice',
      default: 'show',
      neutral: 'show',
      label: 'Likes',
      choices: visibility,
      icon: icons.likes,
    },
    bookmarks: {
      type: 'choice',
      default: 'show',
      neutral: 'show',
      label: 'Bookmarks',
      choices: visibility,
      icon: icons.bookmarks,
    },
    views: {
      type: 'choice',
      default: 'show',
      // X no longer draws views under posts in timelines, so hiding them is what leaves X alone.
      neutral: 'hide',
      label: 'Views',
      description: 'X stopped showing these in timelines. Show puts them back.',
      choices: visibility,
      icon: icons.views,
    },
    followers: {
      type: 'choice',
      default: 'show',
      neutral: 'show',
      label: 'Followers',
      description: 'On profiles and hover cards.',
      choices: visibility,
      icon: icons.followers,
    },
  },
  run(ctx) {
    if (ctx.options.views === 'hide') return;

    // X still sends each post's view count and no longer draws it in timelines. It goes back
    // where it was, after the like button, as the action row's ::after (style.css): the row is
    // tagged with the number and nothing is inserted.
    const check = (article: HTMLElement) => {
      const row = article.querySelector<HTMLElement>(ACTIONS);
      if (!row) return;
      const id = tweetIdOf(article);
      const post = id ? getTweet(id) : undefined;
      // A repost is drawn with the original's counts.
      const shown = post?.repostOf ? getTweet(post.repostOf) : post;
      const views =
        // An ad is left as X drew it, and so is a post X still draws the count on.
        shown?.views && !post?.promoted && !shown.promoted && !article.querySelector(ANALYTICS)
          ? shortCount(shown.views)
          : undefined;
      if (!views) delete row.dataset.elevenViews;
      else if (row.dataset.elevenViews !== views) row.dataset.elevenViews = views;
    };
    const checkAll = () => {
      for (const article of document.querySelectorAll<HTMLElement>(sel.tweet)) check(article);
    };

    ctx.watch(sel.tweet, check);
    ctx.onData(checkAll);
    return () => {
      for (const row of document.querySelectorAll<HTMLElement>('[data-eleven-views]')) {
        delete row.dataset.elevenViews;
      }
    };
  },
});
