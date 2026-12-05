import { describe, expect, it } from 'vitest';
import { addCounts, monthOf, readStats, statsLine, validCounts } from '../src/core/stats.ts';

describe('filtered counts', () => {
  it('adds a batch to the totals and to its month', () => {
    let stats = readStats(undefined);
    stats = addCounts(stats, { bots: 2, reposts: 1 }, '2026-10');
    stats = addCounts(stats, { bots: 3 }, '2026-11');
    expect(stats).toEqual({
      total: { bots: 5, reposts: 1 },
      months: { '2026-10': { bots: 2, reposts: 1 }, '2026-11': { bots: 3 } },
    });
  });

  it('names months in local time', () => {
    expect(monthOf(new Date(2026, 0, 31, 23, 59))).toBe('2026-01');
  });

  it('keeps only whole positive counts for feature ids', () => {
    expect(validCounts({ bots: 2, 'reply-triage': 1.5, reposts: -1, 'Not An Id': 3 })).toEqual({
      bots: 2,
    });
    expect(validCounts('bots')).toEqual({});
  });

  it('words a filter’s line, with this month once it differs from the total', () => {
    const stats = addCounts(
      addCounts(readStats(undefined), { bots: 1200 }, '2026-10'),
      { bots: 4, reposts: 1 },
      '2026-11',
    );
    const nouns = ['post', 'posts'] as const;
    expect(statsLine(stats, 'bots', nouns, '2026-11')).toBe(
      '1,204 posts filtered so far, 4 this month.',
    );
    expect(statsLine(stats, 'reposts', nouns, '2026-11')).toBe('1 post filtered so far.');
    expect(statsLine(stats, 'stray-replies', nouns, '2026-11')).toBeUndefined();
  });
});
