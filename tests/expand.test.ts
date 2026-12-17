import { describe, expect, it } from 'vitest';
import { expandPosts } from '../src/page/expand.ts';

const PREVIEW = 'a'.repeat(280);

/** A long post as X sends it: a 280-character preview and the whole text beside it. */
function longPost(full: string, extra: Record<string, unknown> = {}) {
  return {
    rest_id: '1',
    legacy: { full_text: PREVIEW, display_text_range: [0, 280], entities: {} },
    note_tweet: {
      is_expandable: true,
      note_tweet_results: {
        result: { text: full, entity_set: { urls: [], user_mentions: [{ screen_name: 'x' }] } },
      },
    },
    ...extra,
  };
}

describe('expandPosts', () => {
  it('shows a post in full when the whole text is within the limit', () => {
    const full = PREVIEW + 'b'.repeat(280);
    const post = longPost(full);
    expect(expandPosts({ data: [post] }, 2)).toBe(1);
    expect(post.legacy.full_text).toBe(full);
    expect(post.legacy.display_text_range).toEqual([0, 560]);
    expect(post.legacy.entities).toMatchObject({ user_mentions: [{ screen_name: 'x' }] });
    expect(post).not.toHaveProperty('note_tweet');
  });

  it('leaves a post over the limit as X sent it', () => {
    const post = longPost(PREVIEW + 'b'.repeat(281));
    const before = structuredClone(post);
    expect(expandPosts({ data: [post] }, 2)).toBe(0);
    expect(post).toEqual(before);
  });

  it('counts line breaks as the room they take', () => {
    // 100 more characters would fit 1.5×; spread over 20 short lines they would not.
    expect(expandPosts(longPost(PREVIEW + 'b'.repeat(100)), 1.5)).toBe(1);
    expect(expandPosts(longPost(PREVIEW + 'bbbb\n'.repeat(20)), 1.5)).toBe(0);
  });

  it('keeps attached media pointing at its link after the text', () => {
    const link = 'https://t.co/abc';
    const media = () => [{ url: link, indices: [281, 297] }];
    const full = PREVIEW + 'b'.repeat(20);
    const post = longPost(full);
    Object.assign(post.legacy, {
      full_text: `${PREVIEW} ${link}`,
      entities: { media: media() },
      extended_entities: { media: media() },
    });
    expect(expandPosts(post, 2)).toBe(1);
    expect(post.legacy.full_text).toBe(`${full} ${link}`);
    expect(post.legacy.display_text_range).toEqual([0, 300]);
    expect(post.legacy).toMatchObject({
      entities: { media: [{ indices: [301, 317] }] },
      extended_entities: { media: [{ indices: [301, 317] }] },
    });
  });

  it('keeps the handles a reply starts with and moves the whole text along', () => {
    const link = 'https://t.co/abc';
    const handles = '@ow @Shpigford ';
    const start = handles.length;
    const full = `${PREVIEW} @AmpCode`;
    const post = longPost(full);
    const leading = [
      { screen_name: 'ow', indices: [0, 3] },
      { screen_name: 'Shpigford', indices: [4, 14] },
    ];
    Object.assign(post.legacy, {
      full_text: `${handles}${PREVIEW} ${link}`,
      display_text_range: [start, start + 280],
      entities: {
        user_mentions: leading,
        media: [{ url: link, indices: [start + 281, start + 297] }],
      },
    });
    Object.assign(post.note_tweet.note_tweet_results.result.entity_set, {
      user_mentions: [{ screen_name: 'AmpCode', indices: [281, 289] }],
    });
    expect(expandPosts(post, 2)).toBe(1);
    expect(post.legacy).toMatchObject({
      full_text: `${handles}${full} ${link}`,
      display_text_range: [start, start + 289],
      entities: {
        user_mentions: [
          ...leading,
          { screen_name: 'AmpCode', indices: [start + 281, start + 289] },
        ],
        media: [{ indices: [start + 290, start + 306] }],
      },
    });
    expect(post).not.toHaveProperty('note_tweet');
  });

  it.each([
    [
      'formatted text',
      (p: ReturnType<typeof longPost>) => {
        Object.assign(p.note_tweet.note_tweet_results.result, {
          richtext: { richtext_tags: [{ from_index: 0, to_index: 4, richtext_types: ['Bold'] }] },
        });
      },
    ],
    [
      'pictures between paragraphs',
      (p: ReturnType<typeof longPost>) => {
        Object.assign(p.note_tweet.note_tweet_results.result, {
          media: { inline_media: [{ media_id: '9', index: 300 }] },
        });
      },
    ],
    [
      'something other than handles before its visible text',
      (p: ReturnType<typeof longPost>) => {
        p.legacy.display_text_range = [12, 280];
      },
    ],
    [
      'reply handles and an entity with no position',
      (p: ReturnType<typeof longPost>) => {
        p.legacy.full_text = `@ow ${PREVIEW}`;
        p.legacy.display_text_range = [4, 284];
      },
    ],
    [
      'a whole text that does not start with the preview',
      (p: ReturnType<typeof longPost>) => {
        p.note_tweet.note_tweet_results.result.text = 'c'.repeat(300);
      },
    ],
  ])('leaves alone a post with %s', (_, change) => {
    const post = longPost(PREVIEW + 'b'.repeat(20));
    change(post);
    const before = structuredClone(post);
    expect(expandPosts(post, 4)).toBe(0);
    expect(post).toEqual(before);
  });

  it('expands a reposted post but not a quoted one', () => {
    const full = PREVIEW + 'b'.repeat(20);
    const reposted = longPost(full);
    const quoted = longPost(full);
    const response = {
      legacy: { retweeted_status_result: { result: reposted } },
      quoted_status_result: { result: quoted },
    };
    expect(expandPosts(response, 2)).toBe(1);
    expect(reposted.legacy.full_text).toBe(full);
    expect(quoted.legacy.full_text).toBe(PREVIEW);
  });
});
