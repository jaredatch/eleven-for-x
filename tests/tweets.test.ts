import { describe, expect, it } from 'vitest';
import { addTweets, answeredBy, reposterOf, type TweetMeta } from '../src/core/tweets.ts';

const tweet = (id: string, handle: string, replyToId?: string): TweetMeta => ({
  id,
  authorId: handle,
  handle,
  blueVerified: false,
  orgVerified: false,
  following: false,
  followedBy: false,
  replyToId,
  text: '',
});

describe('answeredBy', () => {
  // root ← a (stranger) ← b (stranger) ← c (KevinRose); root ← d (stranger) ← e (stranger)
  addTweets([
    tweet('root', 'kevinrose'),
    tweet('a', 'ajsharp', 'root'),
    tweet('b', 'quanta', 'a'),
    tweet('c', 'KevinRose', 'b'),
    tweet('d', 'kylhii', 'root'),
    tweet('e', 'other', 'd'),
  ]);
  const author = new Set(['kevinrose']);

  it('finds the author answering anywhere down the chain', () => {
    expect(answeredBy('b', author)).toBe(true);
    expect(answeredBy('a', author)).toBe(true);
  });

  it('ignores branches the author never answered, and the answer itself', () => {
    expect(answeredBy('d', author)).toBe(false);
    expect(answeredBy('c', author)).toBe(false);
  });
});

describe('reposterOf', () => {
  it('names who reposted a post by account id, which outlives a handle change', () => {
    addTweets([{ ...tweet('wrapper', 'Reposter'), authorId: '42', repostOf: 'original' }]);
    expect(reposterOf('original')).toEqual({ id: '42', handle: 'Reposter' });
    expect(reposterOf('wrapper')).toBeUndefined();
  });
});
