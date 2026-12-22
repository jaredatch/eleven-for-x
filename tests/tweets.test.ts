import { describe, expect, it } from 'vitest';
import { addTweets, answeredBy, getTweet, reposterOf, type TweetMeta } from '../src/core/tweets.ts';
import { addUsers, getUser } from '../src/core/users.ts';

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

describe('copies of the same post', () => {
  const card = { tco: 'https://t.co/a', url: 'https://example.com/' };

  it('add to what is known, never take from it', () => {
    addTweets([{ ...tweet('same', 'author', 'root'), blueVerified: true, card, text: 'whole' }]);
    addTweets([{ id: 'same', authorId: 'author', handle: 'author', text: '' }]);
    addTweets([{ id: 'same', authorId: 'author', handle: 'author', text: 'wh', card: undefined }]);
    expect(getTweet('same')).toMatchObject({
      blueVerified: true,
      following: false,
      replyToId: 'root',
      card,
      text: 'whole',
    });
  });

  it('stay an ad once one was', () => {
    addTweets([{ ...tweet('ad', 'brand'), promoted: true }]);
    addTweets([tweet('ad', 'brand')]);
    expect(getTweet('ad')?.promoted).toBe(true);
  });

  it('go by the newer one where they disagree', () => {
    addTweets([{ ...tweet('followed', 'before'), text: 'cut' }]);
    addTweets([{ ...tweet('followed', 'after'), following: true, text: 'cut short no more' }]);
    expect(getTweet('followed')).toMatchObject({
      handle: 'after',
      following: true,
      text: 'cut short no more',
    });
  });
});

describe('addUsers', () => {
  it('keeps what a thinner copy leaves out', () => {
    addUsers([{ id: '1', handle: 'Someone', createdAt: 5, followers: 2 }]);
    addUsers([{ id: '1', handle: 'someone', createdAt: undefined, followers: 3 }]);
    expect(getUser('SOMEONE')).toMatchObject({ createdAt: 5, followers: 3 });
  });
});

describe('reposterOf', () => {
  it('names who reposted a post by account id, which outlives a handle change', () => {
    addTweets([{ ...tweet('wrapper', 'Reposter'), authorId: '42', repostOf: 'original' }]);
    expect(reposterOf('original')).toEqual({ id: '42', handle: 'Reposter' });
    expect(reposterOf('wrapper')).toBeUndefined();
  });
});
