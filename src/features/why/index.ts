import { tweetIdOf } from '../../core/dom.ts';
import { defineFeature } from '../../core/feature.ts';
import { entrySource, getTweet } from '../../core/tweets.ts';
import { sel, selectedHomeTab, viewerHandle } from '../../x/selectors.ts';
import { whyTips } from './tip.ts';

const FOR_YOU_TAB = 0;

/**
 * Why X put a post in For you, from the recommender its timeline entry names. Posts picked
 * because you follow someone (`for_you_in_network`) need no explaining; a recommender this
 * version doesn't know still made a suggestion.
 */
export function whyLabel(source: string | undefined): string | undefined {
  if (!source?.startsWith('for_you_') || source === 'for_you_in_network') return undefined;
  // SimClusters: posts popular in the interest communities X has placed you in.
  if (source.startsWith('for_you_simclusters')) return 'Suggested · popular in your interests';
  // Phoenix: X's model matching posts to what you have liked, replied to and lingered on.
  if (source.startsWith('for_you_phoenix')) return 'Suggested · based on what you engage with';
  return 'Suggested';
}

export default defineFeature({
  id: 'why',
  name: 'Why this post?',
  description:
    'In For you, a small mark after the timestamp on posts X suggested. Point at it to see why.',
  default: true,
  keywords: ['algorithm', 'suggested', 'recommended', 'for you', 'label', 'not following'],
  run(ctx) {
    let onHome = false;

    const check = (cell: HTMLElement) => {
      const article = cell.querySelector(sel.tweet);
      const id = article && tweetIdOf(article);
      const tweet = id ? getTweet(id) : undefined;
      const label =
        onHome &&
        article &&
        tweet &&
        selectedHomeTab() === FOR_YOU_TAB &&
        // Someone you follow is reason enough, and X's own line ("… reposted") already says why.
        // When X didn't say whether you follow them, neither does this.
        tweet.following === false &&
        tweet.handle.toLowerCase() !== viewerHandle() &&
        !article.querySelector(sel.socialContext)
          ? whyLabel(entrySource(tweet.id))
          : undefined;
      if (!label) delete cell.dataset.elevenWhy;
      else if (cell.dataset.elevenWhy !== label) cell.dataset.elevenWhy = label;
    };
    const checkAll = () => {
      for (const cell of document.querySelectorAll<HTMLElement>(sel.cell)) check(cell);
    };

    ctx.onRoute((route) => {
      onHome = route.name === 'home';
      checkAll();
    });
    ctx.onData(checkAll);
    ctx.watch(sel.cell, check);
    whyTips(ctx.signal);
    return () => {
      for (const cell of document.querySelectorAll<HTMLElement>('[data-eleven-why]')) {
        delete cell.dataset.elevenWhy;
      }
    };
  },
});
