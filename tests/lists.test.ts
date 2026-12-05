import { describe, expect, it } from 'vitest';
import { clankwall, levelsio } from '../scripts/lists.ts';
import { accountsIn, type Feed, parseFeed } from '../src/core/lists.ts';

const line = (id: string, spam: number, ai: number, sampled: number) =>
  JSON.stringify({ id, username: `u${id}`, spam_flags: spam, ai_flags: ai, sampled });

describe('clankwall', () => {
  it('keeps only repeated evidence in the strict tier', () => {
    const [spam] = clankwall(
      [
        line('1', 1, 0, 1), // one reply, flagged: could be anyone
        line('2', 2, 0, 2), // still under three flags
        line('3', 3, 0, 3), // three of three
        line('4', 3, 0, 6), // exactly half
        line('5', 3, 0, 7), // mostly unflagged replies
        '',
      ].join('\n'),
    );
    expect(spam).toMatchObject({ reason: 'spam', strict: '3\n4', rest: '1\n2\n5' });
  });

  it('lists an account as AI when at least half of its flagged replies were', () => {
    const [spam, ai] = clankwall(
      [
        line('1', 10, 0, 10), // spam only
        line('2', 10, 4, 10), // some AI-style replies, mostly spam
        line('3', 10, 5, 10), // half
        line('4', 1, 1, 1), // one AI-style reply
      ].join('\n'),
    );
    expect(spam).toMatchObject({ reason: 'spam', strict: '1\n2', rest: '' });
    expect(ai).toMatchObject({ reason: 'ai', strict: '3', rest: '4' });
  });

  it('refuses a line without a numeric account id', () => {
    expect(() => clankwall('{"username":"someone","spam_flags":9,"sampled":9}')).toThrow();
    expect(() => clankwall('<html>Service unavailable</html>')).toThrow();
  });
});

describe('levelsio', () => {
  const account = (id: string, status: string, reason: string | null = null) => ({
    id,
    username: `u${id}`,
    status,
    reason,
    blocked_at: null,
    evidence: [],
  });
  const file = (accounts: unknown) => JSON.stringify({ total: 0, accounts });

  it('takes the accounts blocked with a public reply and the likely ones, all as strict', () => {
    const [ai, spam] = levelsio(
      file([
        account('1', 'confirmed', 'ai_reply'),
        account('2', 'unreviewed'), // an older silent block: could be for anything
        account('3', 'likely'), // a silent block, guessed from the account's age
        account('4', 'flagged'), // an outside check's guess, no block behind it
        account('5', 'confirmed', 'spam'),
        account('6', 'confirmed', 'ai_reply'),
      ]),
    );
    expect(ai).toMatchObject({ reason: 'ai', strict: '1\n3\n6', rest: '' });
    expect(spam).toMatchObject({ reason: 'spam', strict: '5', rest: '' });
  });

  it('refuses a file that is not the account list', () => {
    expect(() => levelsio(file([{ username: 'someone', status: 'confirmed' }]))).toThrow();
    expect(() => levelsio('{"error":"rate limited"}')).toThrow();
    expect(() => levelsio('<html>Service unavailable</html>')).toThrow();
  });
});

const feed: Feed = {
  version: 1,
  updated: '2026-11-10T00:00:00.000Z',
  lists: [
    { source: 'https://a.example', reason: 'spam', strict: '1\n2', rest: '3' },
    { source: 'https://b.example', reason: 'ai', strict: '2\n4', rest: '' },
  ],
};

describe('accountsIn', () => {
  it('maps each strict account to the reason of the first list that flags it', () => {
    expect([...accountsIn(feed, 'standard')]).toEqual([
      ['1', 'spam'],
      ['2', 'spam'],
      ['4', 'ai'],
    ]);
  });

  it('adds the rest of each list for "all"', () => {
    expect([...accountsIn(feed, 'everything').keys()].sort()).toEqual(['1', '2', '3', '4']);
  });

  it('is empty until a feed has downloaded', () => {
    expect(accountsIn(undefined, 'everything').size).toBe(0);
  });
});

describe('parseFeed', () => {
  it('accepts a feed the publisher writes', () => {
    expect(parseFeed(JSON.parse(JSON.stringify(feed)))).toEqual(feed);
  });

  it.each([
    ['a later format', { ...feed, version: 2 }],
    ['no lists', { version: 1, updated: feed.updated }],
    ['handles where ids belong', { ...feed, lists: [{ ...feed.lists[0], strict: 'someone' }] }],
    ['an error page', '<html>Not found</html>'],
    ['nothing', null],
  ])('rejects %s', (_, data) => {
    expect(parseFeed(data)).toBeUndefined();
  });
});
