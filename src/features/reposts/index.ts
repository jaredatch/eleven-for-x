import {
  release,
  releaseAll,
  type Treatment,
  treat,
  treatmentChoices,
} from '../../core/collapse.ts';
import { defineFeature } from '../../core/feature.ts';
import { getPeople, onPeopleChanged } from '../../core/people.ts';
import type { Route } from '../../core/route.ts';
import { filteredNote } from '../../core/stats.ts';
import { getTweet, type Reposter, reposterOf, type TweetMeta } from '../../core/tweets.ts';
import { getUser } from '../../core/users.ts';
import { closeMenu } from '../../ui/menu.ts';
import { xPage } from '../../x/page.ts';
import { sel } from '../../x/selectors.ts';
import { filterable } from '../../x/surface.ts';
import { openPersonMenu, setRepostsOn } from '../people/menu.ts';

const hasRules = () =>
  Object.values(getPeople()).some(
    (person) =>
      (person.reposts && person.reposts !== 'show') || (person.quotes && person.quotes !== 'show'),
  );

export default defineFeature({
  id: 'reposts',
  name: 'Reposts and quotes',
  description: 'Collapse or hide reposts and quote posts in Home and lists.',
  default: false,
  newClient: true,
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
  // Collapsed or hidden reposts or quote posts shorten the timeline, so X's infinite scroll gets paced.
  page: ({ reposts, quotes }) => ({
    pace: reposts !== 'show' || quotes !== 'show' || hasRules() ? ['timeline'] : [],
  }),
  // Home and lists only: a profile's Reposts tab is left as X shows it.
  reads: ({ reposts, quotes }) =>
    reposts !== 'show' || quotes !== 'show' || hasRules() ? ['home', 'list'] : [],
  note: filteredNote('reposts', ['repost or quote post', 'reposts and quote posts']),
  run(ctx) {
    setRepostsOn(true);
    const page = xPage();
    let route: Route | undefined;

    /** The account that reposted a post into this timeline, unless it is their own post. */
    const reposterIn = (el: HTMLElement, tweet: TweetMeta): Reposter | undefined => {
      // A repost shows the original post under a "reposted" line, which names who reposted it.
      // Two people can repost the same post, so X's data has to be about this one.
      // Reposting your own post is just a bump, so it's left alone.
      const handle = page.reposter(el);
      if (!handle || handle.toLowerCase() === tweet.handle.toLowerCase()) return undefined;
      const latest = reposterOf(tweet.id);
      if (latest?.handle.toLowerCase() === handle.toLowerCase()) return latest;
      return getUser(handle);
    };

    /** The box with the "reposted" line at its top, which the link to a person's rule goes on. */
    const boxOf = (el: HTMLElement) =>
      el.matches('[role="article"]') ? el : el.querySelector<HTMLElement>(sel.tweet);

    /** Whoever wrote the post quoted in this one, by X's data or by the quote's address. */
    const quotedHandle = (el: HTMLElement, id: string) =>
      getTweet(id)?.handle ??
      el
        .querySelector(`[data-href$="/status/${id}"]`)
        ?.getAttribute('data-href')
        ?.match(/^\/(\w+)\//)?.[1];

    const check = (el: HTMLElement) => {
      const box = boxOf(el);
      const id = page.idOf(el);
      const tweet = id ? getTweet(id) : undefined;
      const here = (route?.name === 'home' || route?.name === 'list') && allowed(route);
      // An ad stays as X shows it, and so does a post X said nothing about: it may be one.
      if (!here || !box || !id || !tweet || tweet.promoted) {
        delete box?.dataset.elevenReposts;
        return release(el, 'reposts');
      }

      const reposter = reposterIn(el, tweet);
      // Same for quoting yourself, which usually just adds to your own post.
      const quoted = tweet.quoteOf ? quotedHandle(el, tweet.quoteOf) : undefined;
      const selfQuote = quoted?.toLowerCase() === tweet.handle.toLowerCase();
      const quoter = tweet.quoteOf && !selfQuote ? tweet.handle : undefined;
      let treatment: Treatment = 'show';
      let label = '';
      if (reposter) {
        // The reader's rule for this person, or else the Reposts setting.
        treatment = getPeople()[reposter.id]?.reposts ?? ctx.options.reposts;
        label = `Reposted by @${reposter.handle}`;
      } else if (quoter) {
        // The reader's rule for this person, or else the Quote posts setting.
        treatment = getPeople()[tweet.authorId]?.quotes ?? ctx.options.quotes;
        label = `Quote post by @${quoter}`;
      }
      // The link to this person's rule, drawn at the end of the "reposted" line (style.css).
      if (reposter) box.dataset.elevenReposts = `Reposts from @${reposter.handle}`;
      else delete box.dataset.elevenReposts;
      treat(el, 'reposts', treatment, `${label} · show`, id);
    };
    const checkAll = () => {
      for (const el of document.querySelectorAll<HTMLElement>(page.post)) check(el);
    };
    const allowed = filterable(ctx, checkAll);

    // The link is the box's ::after, so a click on it lands on the box itself. So does a click on
    // the box's own padding, around the content that covers the rest: the link sits inside that,
    // on the top line (style.css; it ends 24px down on the old client, 28px on the new one).
    document.addEventListener(
      'click',
      (event) => {
        const box = event.target as HTMLElement | null;
        // A click that just opened a collapsed post was for its line, drawn in the same place.
        if (box?.dataset?.elevenReposts === undefined || event.defaultPrevented) return;
        if (box.matches('[data-eleven-collapsed]:not([data-eleven-open])')) return;
        const edges = box.getBoundingClientRect();
        const style = getComputedStyle(box);
        const side = Number.parseFloat(style.paddingRight) || 0;
        const top = Number.parseFloat(style.paddingTop) || 0;
        // On a labelled new-client post, the hover link fills the full-width 28px strip at the top
        // (below Catch-up's divider when both land on the same post).
        if (box.dataset.elevenLabelled !== undefined) {
          const offset =
            box.dataset.elevenMarker !== undefined
              ? Number.parseFloat(style.getPropertyValue('--eleven-marker-height')) || 42
              : 0;
          if (event.clientX < edges.left || event.clientX > edges.right) return;
          if (event.clientY < edges.top + offset || event.clientY > edges.top + offset + 28) return;
        } else {
          if (event.clientX < edges.left + side || event.clientX > edges.right - side) return;
          if (
            event.clientY < edges.top + top ||
            event.clientY > edges.top + Math.max(28, top + 16)
          ) {
            return;
          }
        }
        const el = box.closest<HTMLElement>(page.post);
        const tweet = el ? getTweet(page.idOf(el) ?? '') : undefined;
        const reposter = el && tweet && reposterIn(el, tweet);
        if (!reposter) return;
        event.preventDefault();
        event.stopPropagation();
        openPersonMenu(reposter, { x: event.clientX, y: event.clientY });
      },
      { capture: true, signal: ctx.signal },
    );

    ctx.onRoute((next) => {
      route = next;
      closeMenu();
      checkAll();
    });
    ctx.onData(checkAll);
    ctx.watch(page.post, check);
    const stopListening = onPeopleChanged(checkAll);
    return () => {
      setRepostsOn(false);
      stopListening();
      closeMenu();
      releaseAll('reposts');
      for (const box of document.querySelectorAll<HTMLElement>('[data-eleven-reposts]')) {
        delete box.dataset.elevenReposts;
      }
    };
  },
});
