import { afterEach, describe, expect, it } from 'vitest';
import { startPacePill } from '../src/content/pace.ts';
import { events, receive, send } from '../src/core/bridge.ts';
import { extractBottomCursors, isRepliesDetail, Pacer, surfaceOf } from '../src/page/pace.ts';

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

  it('checks whether a load would be held without counting it', () => {
    const pacer = new Pacer(options);
    for (const t of [0, 100]) pacer.allow(t);
    expect(pacer.wouldHold(200)).toBe(false);
    expect(pacer.wouldHold(250)).toBe(false);
    // Still room for the third load, because wouldHold didn't count.
    expect(pacer.allow(300)).toBe(true);
    expect(pacer.wouldHold(400)).toBe(true);
    pacer.action(450);
    expect(pacer.wouldHold(500)).toBe(false);
    expect(pacer.wouldHold(1_500)).toBe(true);
  });
});

describe('isRepliesDetail', () => {
  it('matches only the old-client TweetDetail operation', () => {
    expect(isRepliesDetail('TweetDetail')).toBe(true);
    expect(isRepliesDetail('TweetDetailQuery')).toBe(false);
    expect(isRepliesDetail('HomeTimeline')).toBe(false);
    expect(isRepliesDetail(undefined)).toBe(false);
  });
});

describe('surfaceOf', () => {
  it('paces replies, timelines and search on both clients, and nothing else', () => {
    expect(surfaceOf('TweetDetail')).toBe('replies');
    expect(surfaceOf('HomeTimeline')).toBe('timeline');
    expect(surfaceOf('HomeLatestTimeline')).toBe('timeline');
    expect(surfaceOf('HomeLatestTimelineQuery')).toBe('timeline');
    expect(surfaceOf('ListLatestTweetsTimeline')).toBe('timeline');
    expect(surfaceOf('ListTimeline')).toBe('timeline');
    expect(surfaceOf('ListTimelineQuery')).toBe('timeline');
    expect(surfaceOf('UserOriginalsTimeline')).toBeUndefined();
    expect(surfaceOf('UserRepliesTimeline')).toBe('timeline');
    expect(surfaceOf('UserRepostsTimeline')).toBe('timeline');
    expect(surfaceOf('HomeTimelineQuery')).toBe('timeline');
    expect(surfaceOf('TweetDetailQuery')).toBe('replies');
    expect(surfaceOf('SearchTimeline')).toBe('search');
    expect(surfaceOf('SearchByRawQuery')).toBe('search');
    // Old-client profile operations and unknown profile tabs stay unpaced.
    expect(surfaceOf('UserTweets')).toBeUndefined();
    expect(surfaceOf('UserTweetsAndReplies')).toBeUndefined();
    expect(surfaceOf('UserMedia')).toBeUndefined();
    expect(surfaceOf('UserLikesTimeline')).toBeUndefined();
    expect(surfaceOf('UserMediaTimeline')).toBeUndefined();
    expect(surfaceOf('UserByScreenName')).toBeUndefined();
    expect(surfaceOf(undefined)).toBeUndefined();
  });
});

describe('extractBottomCursors', () => {
  it('finds next-page cursors on the old client but not top or show-more ones', () => {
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

  it('finds snake_case bottom cursors on the new client and ignores top, gap and show-more', () => {
    const cursor = (cursor_type: string, value: string) => ({
      entry_id: `cursor-${cursor_type.toLowerCase()}-1`,
      content: { __typename: 'TimelineTimelineCursor', cursor_type, value },
    });
    const response = {
      data: {
        home: {
          home_timeline_urt: {
            instructions: [
              {
                entries: [
                  cursor('Top', 'top-cursor'),
                  cursor('Gap', 'gap-cursor'),
                  cursor('ShowMore', 'show-more'),
                  cursor('ShowMoreThreads', 'show-more-threads'),
                  cursor('Bottom', ''),
                  cursor('Bottom', 'bottom-cursor'),
                ],
              },
            ],
          },
        },
      },
    };
    expect(extractBottomCursors(response)).toEqual(['bottom-cursor']);
  });
});

describe('startPacePill', () => {
  let scope = new AbortController();

  afterEach(() => {
    scope.abort();
    scope = new AbortController();
  });

  it('shows the pill when held, removes it on paceCleared, and releases on click', () => {
    startPacePill(scope.signal);
    let released = 0;
    receive(events.paceRelease, () => released++, scope.signal);

    send(events.paceHeld, 'search');
    const host = document.getElementById('eleven-pace-host');
    expect(host?.shadowRoot?.querySelector('button')?.textContent).toBe('Show more results');

    send(events.paceCleared);
    expect(document.getElementById('eleven-pace-host')).toBeNull();

    send(events.paceHeld, 'timeline');
    const button = document
      .getElementById('eleven-pace-host')
      ?.shadowRoot?.querySelector('button') as HTMLButtonElement | null;
    expect(button?.textContent).toBe('Show more posts');
    button?.click();
    expect(document.getElementById('eleven-pace-host')).toBeNull();
    expect(released).toBe(1);
  });
});
