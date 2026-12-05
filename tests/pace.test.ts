import { describe, expect, it } from 'vitest';
import { extractBottomCursors, Pacer, surfaceOf } from '../src/page/pace.ts';

const options = { limit: 3, windowMs: 10_000, graceMs: 1_000 };

describe('Pacer', () => {
  it('allows a few automatic loads, then holds the next', () => {
    const pacer = new Pacer(options);
    expect([0, 100, 200].map((t) => pacer.allow(t))).toEqual([true, true, true]);
    expect(pacer.allow(300)).toBe(false);
  });

  it('lets loads through again once old ones leave the window', () => {
    const pacer = new Pacer(options);
    for (const t of [0, 100, 200]) pacer.allow(t);
    expect(pacer.allow(10_001)).toBe(true);
  });

  it('never holds or counts a load right after the reader clicks', () => {
    const pacer = new Pacer(options);
    for (const t of [0, 100, 200]) pacer.allow(t);
    pacer.action(250);
    expect(pacer.allow(300)).toBe(true);
    expect(pacer.allow(1_300)).toBe(false);
  });

  it('starts a fresh window on reset', () => {
    const pacer = new Pacer(options);
    for (const t of [0, 100, 200]) pacer.allow(t);
    pacer.reset();
    expect(pacer.allow(300)).toBe(true);
  });
});

describe('surfaceOf', () => {
  it('paces replies, timelines and search, nothing else', () => {
    expect(surfaceOf('TweetDetail')).toBe('replies');
    expect(surfaceOf('HomeLatestTimeline')).toBe('timeline');
    expect(surfaceOf('ListLatestTweetsTimeline')).toBe('timeline');
    expect(surfaceOf('SearchTimeline')).toBe('search');
    expect(surfaceOf('UserByScreenName')).toBeUndefined();
  });
});

describe('extractBottomCursors', () => {
  it('finds next-page cursors but not top or show-more ones', () => {
    const cursor = (cursorType: string, value: string) => ({
      entryId: `cursor-${cursorType.toLowerCase()}-1`,
      content: { __typename: 'TimelineTimelineCursor', cursorType, value },
    });
    const response = {
      data: {
        instructions: [
          {
            entries: [
              cursor('Top', 'top'),
              cursor('Bottom', 'next'),
              {
                content: {
                  itemContent: {
                    itemType: 'TimelineTimelineCursor',
                    cursorType: 'ShowMoreThreads',
                    value: 'more',
                  },
                },
              },
            ],
          },
        ],
      },
    };
    expect(extractBottomCursors(response)).toEqual(['next']);
  });
});
