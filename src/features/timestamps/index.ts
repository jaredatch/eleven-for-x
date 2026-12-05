import { defineFeature } from '../../core/feature.ts';

const dateTime = new Intl.DateTimeFormat(undefined, {
  month: 'short',
  day: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
});
const dateTimeYear = new Intl.DateTimeFormat(undefined, {
  year: 'numeric',
  month: 'short',
  day: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
});
const timeOnly = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' });

/** A post's timestamp, in timelines and on its own page. */
const TIMES = 'article time[datetime]';

export function formatTimestamp(date: Date, now = new Date()): string {
  if (date.toDateString() === now.toDateString()) return timeOnly.format(date);
  if (date.getFullYear() === now.getFullYear()) return dateTime.format(date);
  return dateTimeYear.format(date);
}

export default defineFeature({
  id: 'timestamps',
  name: 'Full timestamps',
  description: '“Sep 23, 4:24 PM” instead of “2h”.',
  default: false,
  keywords: ['time', 'date', 'relative', 'absolute'],
  run(ctx) {
    // Weak, so a post X has unmounted isn't kept in memory for the sake of its old label.
    const originals = new WeakMap<HTMLTimeElement, string>();
    const label = (time: HTMLTimeElement) => {
      const iso = time.getAttribute('datetime');
      if (!iso) return;
      const text = formatTimestamp(new Date(iso));
      if (time.textContent === text) return;
      if (!originals.has(time)) originals.set(time, time.textContent ?? '');
      time.textContent = text;
    };

    // X rewrites relative times as they age ("2m" → "3m"); put ours back each time.
    const observer = new MutationObserver((mutations) => {
      for (const mutation of mutations) {
        const time = (mutation.target as Node).parentElement?.closest('time') ?? mutation.target;
        if (time instanceof HTMLTimeElement) label(time);
      }
    });

    ctx.watch(TIMES, (el) => {
      const time = el as HTMLTimeElement;
      label(time);
      observer.observe(time, { childList: true, characterData: true, subtree: true });
    });

    return () => {
      observer.disconnect();
      for (const time of document.querySelectorAll<HTMLTimeElement>(TIMES)) {
        const text = originals.get(time);
        if (text !== undefined) time.textContent = text;
      }
    };
  },
});
