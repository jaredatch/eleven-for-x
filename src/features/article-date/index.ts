import { defineFeature } from '../../core/feature.ts';
import { getTweet } from '../../core/tweets.ts';

const TITLE = '[data-testid="twitter-article-title"]';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

const date = new Intl.DateTimeFormat(undefined, {
  year: 'numeric',
  month: 'short',
  day: 'numeric',
});

/** How long ago, in the unit that reads naturally: "5 hours ago", "3 weeks ago"… */
export function articleAge(time: number, now = Date.now()): string {
  const passed = Math.max(0, now - time);
  const plural = (n: number, unit: string) => `${n} ${unit}${n === 1 ? '' : 's'} ago`;
  if (passed < HOUR) return plural(Math.max(1, Math.floor(passed / MINUTE)), 'minute');
  if (passed < DAY) return plural(Math.floor(passed / HOUR), 'hour');
  const days = Math.floor(passed / DAY);
  if (days < 14) return plural(days, 'day');
  if (days < 60) return plural(Math.floor(days / 7), 'week');
  if (days < 365) return plural(Math.floor(days / 30), 'month');
  return plural(Math.floor(days / 365), 'year');
}

/** "Dec 3, 2026 · 4 days ago" */
export function articleDate(time: number, now = Date.now()): string {
  return `${date.format(time)} · ${articleAge(time, now)}`;
}

/**
 * X puts an article's date under its last line. This repeats it under the title, with its age,
 * as the title's ::after: nothing is inserted, and X's own line at the bottom stays.
 */
export default defineFeature({
  id: 'article-date',
  name: 'Article date at the top',
  description: 'The date and age of an article under its title. X only shows it at the very end.',
  default: true,
  keywords: ['article', 'date', 'time', 'age', 'old', 'published', 'posted'],
  run(ctx) {
    let postId: string | undefined;

    const label = (title: HTMLElement) => {
      // X's own timestamp, at the end of the same article; failing that, the post the page is about.
      const iso = title
        .closest('article')
        ?.querySelector('time[datetime]')
        ?.getAttribute('datetime');
      const parsed = iso ? Date.parse(iso) : Number.NaN;
      const time = Number.isNaN(parsed) ? (postId && getTweet(postId)?.createdAt) || 0 : parsed;
      const text = time ? articleDate(time) : undefined;
      if (!text) delete title.dataset.elevenArticleDate;
      else if (title.dataset.elevenArticleDate !== text) title.dataset.elevenArticleDate = text;
    };
    const labelAll = () => {
      for (const title of document.querySelectorAll<HTMLElement>(TITLE)) label(title);
    };

    ctx.onRoute((route) => {
      postId = route.name === 'status' ? route.id : undefined;
      labelAll();
    });
    ctx.onData(labelAll);
    ctx.watch(TITLE, label);
    return () => {
      for (const title of document.querySelectorAll<HTMLElement>('[data-eleven-article-date]')) {
        delete title.dataset.elevenArticleDate;
      }
    };
  },
});
