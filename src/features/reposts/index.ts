import {
  release,
  releaseAll,
  type Treatment,
  treat,
  treatmentChoices,
} from '../../core/collapse.ts';
import { tweetIdOf } from '../../core/dom.ts';
import { defineFeature } from '../../core/feature.ts';
import { getPeople, onPeopleChanged } from '../../core/people.ts';
import { filteredNote } from '../../core/stats.ts';
import { getTweet, type Reposter, reposterOf } from '../../core/tweets.ts';
import { closeMenu } from '../../ui/menu.ts';
import { sel } from '../../x/selectors.ts';
import { openRepostMenu } from './menu.ts';

const hasRepostRules = () =>
  Object.values(getPeople()).some((person) => person.reposts && person.reposts !== 'show');

export default defineFeature({
  id: 'reposts',
  name: 'Reposts and quotes',
  description: 'Collapse or hide reposts and quote posts in Home and lists.',
  default: false,
  keywords: ['retweets', 'quote tweets', 'reposted', 'filter', 'per person', 'mute reposts'],
  options: {
    reposts: {
      type: 'choice',
      default: 'collapse',
      label: 'Reposts',
      choices: treatmentChoices,
      neutral: 'show',
    },
    quotes: {
      type: 'choice',
      default: 'show',
      label: 'Quote posts',
      choices: treatmentChoices,
      neutral: 'show',
    },
  },
  // Collapsed or hidden reposts shorten the timeline, so X's infinite scroll there gets paced.
  page: ({ reposts, quotes }) => ({
    pace: reposts !== 'show' || quotes !== 'show' || hasRepostRules() ? ['timeline'] : [],
  }),
  note: filteredNote('reposts', ['repost or quote post', 'reposts and quote posts']),
  run(ctx) {
    let active = false;

    /** The account that reposted the post in `article`, unless it is a repost of their own. */
    const reposterIn = (article: Element, id: string): Reposter | undefined => {
      // A repost shows the original post under a "reposted" line. X's data says who reposted it.
      // Reposting your own post is just a bump, so it's left alone.
      const reposter = article.querySelector(sel.socialContext) ? reposterOf(id) : undefined;
      const self = reposter?.handle.toLowerCase() === getTweet(id)?.handle.toLowerCase();
      return self ? undefined : reposter;
    };

    const check = (cell: HTMLElement) => {
      const article = cell.querySelector<HTMLElement>(sel.tweet);
      const id = article && tweetIdOf(article);
      const tweet = id ? getTweet(id) : undefined;
      // An ad stays as X shows it.
      if (!active || !article || !id || tweet?.promoted) {
        delete article?.dataset.elevenReposts;
        return release(cell, 'reposts');
      }

      const reposter = reposterIn(article, id);
      // Same for quoting yourself, which usually just adds to your own post.
      const quoted = tweet?.quoteOf ? getTweet(tweet.quoteOf) : undefined;
      const selfQuote = quoted?.handle.toLowerCase() === tweet?.handle.toLowerCase();
      const quoter = tweet?.quoteOf && !selfQuote ? tweet.handle : undefined;
      let treatment: Treatment = 'show';
      let label = '';
      if (reposter) {
        // The reader's rule for this person, or else the Reposts setting.
        treatment = getPeople()[reposter.id]?.reposts ?? ctx.options.reposts;
        label = `Reposted by @${reposter.handle}`;
      } else if (quoter) {
        treatment = ctx.options.quotes;
        label = `Quote post by @${quoter}`;
      }
      // The link to this person's rule, drawn at the end of the "reposted" line (style.css).
      if (reposter) article.dataset.elevenReposts = `Reposts from @${reposter.handle}`;
      else delete article.dataset.elevenReposts;
      treat(cell, 'reposts', treatment, `${label} · show`, id);
    };
    const checkAll = () => {
      for (const cell of document.querySelectorAll<HTMLElement>(sel.cell)) check(cell);
    };

    // The link is the article's ::after, so a click on it lands on the article itself. So does a
    // click on the article's side padding: the link sits inside that, on the top line (style.css
    // puts it 8px down, 16px tall).
    document.addEventListener(
      'click',
      (event) => {
        const article = event.target as HTMLElement | null;
        if (article?.dataset?.elevenReposts === undefined) return;
        const box = article.getBoundingClientRect();
        const padding = Number.parseFloat(getComputedStyle(article).paddingRight) || 0;
        if (event.clientX < box.left + padding || event.clientX > box.right - padding) return;
        if (event.clientY > box.top + 28) return;
        const id = tweetIdOf(article);
        const reposter = id ? reposterIn(article, id) : undefined;
        if (!reposter) return;
        event.preventDefault();
        event.stopPropagation();
        openRepostMenu(reposter, { x: event.clientX, y: event.clientY });
      },
      { capture: true, signal: ctx.signal },
    );

    ctx.onRoute((route) => {
      active = route.name === 'home' || route.name === 'list';
      closeMenu();
      checkAll();
    });
    ctx.onData(checkAll);
    ctx.watch(sel.cell, check);
    const stopListening = onPeopleChanged(checkAll);
    return () => {
      stopListening();
      closeMenu();
      releaseAll('reposts');
      for (const article of document.querySelectorAll<HTMLElement>('[data-eleven-reposts]')) {
        delete article.dataset.elevenReposts;
      }
    };
  },
});
