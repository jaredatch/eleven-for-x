// Posts read from X's own store on its new client: the same facts a response would have given, and
// nothing at all when anything is not as expected.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { extractTweets } from '../src/page/extract.ts';
import { XStore } from '../src/page/store.ts';
import {
  cursorEntry,
  entry,
  FakeStore,
  mountReact,
  person,
  repost,
  tweet,
  unmountReact,
} from './helpers/x-store.ts';

type Json = Record<string, unknown>;

let fake: FakeStore;
let store: XStore;
const ids = (list: { id: string }[]) => list.map(({ id }) => id).sort();
const byId = <T extends { id: string }>(list: T[]) =>
  [...list].sort((a, b) => (a.id < b.id ? -1 : 1));
const itemOf = (id: string) =>
  [...fake.records.values()].find((record) => {
    const { __typename, tweet_results } = record as Json;
    const held = fake.records.get(String((tweet_results as Json | undefined)?.__ref)) as Json;
    return __typename === 'TimelineTweet' && held?.rest_id === id;
  }) as Json;

beforeEach(() => {
  fake = new FakeStore();
  store = new XStore();
  mountReact(fake.router);
});
afterEach(unmountReact);

describe('what the store says of a post', () => {
  it('is what the same response says', () => {
    const response = [
      entry(
        tweet('100', {
          author: 'writer',
          verified: true,
          more: {
            url_entities: [{ url: 'https://t.co/a', expanded_url: 'https://news.example/story' }],
            card: {
              __typename: 'Card',
              legacy: {
                __typename: 'LegacyCard',
                name: 'summary_large_image',
                url: 'https://t.co/a',
                binding_values: [
                  { key: 'domain', value: { string_value: 'news.example', type: 'STRING' } },
                ],
              },
            },
          },
        }),
      ),
      entry(
        tweet('101', {
          author: 'asker',
          replyTo: '100',
          conversation: '100',
          person: {
            relationship_perspectives: { following: true, followed_by: true },
            verification: { is_blue_verified: false, verified_type: 'Business' },
          },
          more: {
            details: {
              created_at_ms: 1_790_000_100_000,
              display_text_range: [8, 60],
              full_text: '@writer hey @other, cut sh',
            },
            mention_entities: [
              { id_str: '1', indices: [0, 7], screen_name: 'writer' },
              { id_str: '2', indices: [12, 18], screen_name: 'other' },
            ],
            note_tweet: {
              is_expandable: true,
              note_tweet_results: {
                result: {
                  __typename: 'NoteTweet',
                  text: 'hey @other, not cut short',
                  entity_set: {},
                },
              },
            },
            reply_to_user_results: { rest_id: '9', result: { __typename: 'User', rest_id: '9' } },
            quoted_tweet_results: { rest_id: '50' },
          },
        }),
      ),
      entry(repost('103', 'fan', tweet('102'))),
      entry({
        rest_id: undefined,
        __typename: 'TweetWithVisibilityResults',
        tweet: tweet('104'),
      }),
    ];
    fake.add('timeline', response);

    const { tweets, users } = store.posts(['100', '101', '102', '104']);
    expect(byId(tweets)).toEqual(byId(extractTweets(response)));
    expect(tweets).toHaveLength(5);
    expect(tweets.find(({ id }) => id === '101')).toMatchObject({
      mentions: ['2'],
      text: 'hey @other, not cut short',
      quoteOf: '50',
      orgVerified: true,
    });
    expect(tweets.find(({ id }) => id === '100')?.card?.domain).toBe('news.example');
    expect(users.map(({ handle }) => handle)).toContain('fan');
  });

  it('stays unknown where X said nothing', () => {
    const nothing = {
      is_following: null,
      is_followed_by: null,
      relationship_perspectives: null,
      relationship_counts: { followers: null, following: null },
      verification: { is_blue_verified: null, verified_type: null },
    };
    fake.add('timeline', [
      entry(tweet('110', { person: nothing, more: { mention_entities: null, details: null } })),
      entry(tweet('111', { person: { ...nothing, verification: null } })),
    ]);
    const { tweets } = store.posts(['110', '111']);
    expect(ids(tweets)).toEqual(['110', '111']);
    for (const post of tweets) {
      for (const fact of ['blueVerified', 'orgVerified', 'following', 'followedBy', 'mentions']) {
        expect(post).not.toHaveProperty(fact);
      }
    }
  });

  it('is found when X names the record some other way', () => {
    fake.add('timeline', [entry(tweet('120'))]);
    const key = btoa('Tweet:120');
    fake.records.set('elsewhere', fake.records.get(key));
    fake.records.delete(key);
    for (const record of fake.records.values() as Iterable<Json>) {
      if ((record.result as Json | undefined)?.__ref === key)
        record.result = { __ref: 'elsewhere' };
    }
    expect(ids(store.posts(['120']).tweets)).toEqual(['120']);
  });

  it('comes with the rest of the conversation, and nothing else', () => {
    fake.add('timeline', [
      entry(tweet('130', { author: 'op' })),
      entry(tweet('131', { replyTo: '130', conversation: '130' })),
      entry(tweet('132', { author: 'op', replyTo: '131', conversation: '130' })),
      entry(tweet('139')),
    ]);
    expect(ids(store.posts(['131']).tweets)).toEqual(['130', '131', '132']);
  });

  it('ends where the links go round', () => {
    const post = tweet('140');
    fake.add('timeline', [entry(post)]);
    const record = fake.records.get(btoa('Tweet:140')) as Json;
    const self = { __ref: btoa('Tweet:140') };
    fake.records.set('self', { rest_id: '140', result: self });
    record.quoted_tweet_results = { __ref: 'self' };
    record.reply_to_results = { __ref: 'self' };
    record.tweet = self;
    (fake.records.get(`${btoa('Tweet:140')}:legacy`) as Json).retweeted_status_results = {
      __ref: 'self',
    };
    const round: unknown[] = [];
    round.push(round);
    record.mention_entities = round;
    expect(store.posts(['140']).tweets[0]).toMatchObject({ id: '140', quoteOf: '140' });
  });
});

describe('an ad', () => {
  const promoted = (id: string) => store.posts([id]).tweets.map((t) => [t.id, t.promoted]);

  it('is marked, and so is the post a promoted repost shows', () => {
    fake.add('timeline', [
      entry(tweet('200'), { ad: true }),
      entry(repost('202', 'fan', tweet('201')), { ad: true }),
      entry(tweet('203')),
    ]);
    expect(promoted('200')).toEqual([['200', true]]);
    expect(promoted('201').sort()).toEqual([
      ['201', true],
      ['202', true],
    ]);
    expect(promoted('203')).toEqual([['203', undefined]]);
  });

  it('is one if any timeline has it as one, whatever the others say', () => {
    fake.add('a', [entry(tweet('210'))]).add('b', [entry(tweet('210'), { ad: true })]);
    expect(promoted('210')).toEqual([['210', true]]);
  });

  it('is told by its entry’s id too', () => {
    const named = {
      ...entry(tweet('220')),
      entry_id: 'conversationthread-1-promoted-tweet-220-f00',
    };
    fake.add('timeline', [named]);
    expect(promoted('220')).toEqual([['220', true]]);
  });

  it('is never passed off as an ordinary post: one that may be an ad isn’t reported', () => {
    fake.add('timeline', [entry(tweet('230')), entry(tweet('231'))]);
    delete itemOf('230').promoted_metadata; // X didn't load it.
    fake.add('alone', tweet('232')); // No timeline item has it.
    fake.add('quoting', [
      entry(
        tweet('234', { more: { quoted_tweet_results: { rest_id: '233', result: tweet('233') } } }),
      ),
    ]);
    expect(ids(store.posts(['230', '231', '232', '233', '234']).tweets)).toEqual(['231', '234']);
  });

  it('is told by what the store says now, not when it was first read', () => {
    fake.add('timeline', [entry(tweet('240'))]);
    store.posts(['240']);
    itemOf('240').promoted_metadata = { __ref: 'somewhere' };
    expect(promoted('240')).toEqual([['240', true]]);
  });
});

describe('when things are not as expected', () => {
  const asks = () => [store.posts(['300']), store.isBottom('c')];
  const nothing = [{ tweets: [], users: [] }, false];

  it('says nothing before React has started, and finds the store once it has', () => {
    unmountReact();
    fake.add('timeline', [entry(tweet('300')), cursorEntry('c')]);
    expect(asks()).toEqual(nothing);
    mountReact(fake.router);
    expect(ids(store.posts(['300']).tweets)).toEqual(['300']);
    expect(store.isBottom('c')).toBe(true);
  });

  it('finds the router from an element in main as well', () => {
    unmountReact();
    fake.add('timeline', [entry(tweet('300'))]);
    const root: Json = { child: { memoizedProps: { router: fake.router } } };
    root.stateNode = { current: root };
    const main = document.createElement('main');
    Object.assign(main, { __reactFiber$abc: { return: { return: root } } });
    document.body.append(main);
    expect(ids(store.posts(['300']).tweets)).toEqual(['300']);
    main.remove();
  });

  const context = (relayEnvironment: unknown) => ({ options: { context: { relayEnvironment } } });
  it.each<[string, unknown]>([
    ['no router', undefined],
    ['a router without a store', { options: {} }],
    ['no store', context({ getStore: () => undefined })],
    ['no source', context({ getStore: () => ({}) })],
    ['an odd source', context({ getStore: () => ({ getSource: () => ({ get: 1 }) }) })],
    [
      'records that throw',
      context({
        getStore: () => ({
          getSource: () => ({
            getRecordIDs: () => ['a'],
            get() {
              throw new Error('gone');
            },
          }),
        }),
      }),
    ],
    [
      'records of another kind',
      context({
        getStore: () => ({
          getSource: () => ({
            getRecordIDs: () => ['a', 'b', 'c'],
            get: (id: string) =>
              ({ a: null, b: 'text', c: { __typename: 'TimelineTweet', tweet_results: [1] } })[id],
          }),
        }),
      }),
    ],
  ])('says nothing, given %s', (_what, router) => {
    const warn = vi.spyOn(console, 'warn');
    mountReact(router);
    expect(asks()).toEqual(nothing);
    expect(warn).not.toHaveBeenCalled();
    warn.mockRestore();
  });

  it('gives up on a component tree without a router, however large or tangled', () => {
    const root: Json = {};
    root.stateNode = { current: root };
    let last = root;
    for (let i = 0; i < 20_000; i++) {
      last.child = { sibling: root };
      last = last.child as Json;
    }
    Object.assign(document, { __reactContainer$abc123: root });
    expect(asks()).toEqual(nothing);
  });
});

describe('the work it does', () => {
  it('goes through the records once, however many questions, until there are more', () => {
    for (let i = 0; i < 50; i++) fake.add(`t${i}`, [entry(tweet(String(4000 + i)))]);
    store.posts(['4000']);
    const first = fake.reads;
    fake.reads = 0;
    store.posts(['4001']);
    store.posts(['4999']);
    expect(fake.reads).toBeLessThan(first / 5);

    fake.add('later', [entry(tweet('4999'))]);
    expect(ids(store.posts(['4999']).tweets)).toEqual(['4999']);
  });
});

it('tells the cursor for the next page down from the others', () => {
  fake.add('timeline', [cursorEntry('down'), cursorEntry('up', 'Top')]);
  expect(['down', 'up', 'other'].map((c) => store.isBottom(c))).toEqual([true, false, false]);
  // X can put the next page's in the same record.
  for (const record of fake.records.values() as Iterable<Json>) {
    if (record.value === 'down') record.value = 'further down';
  }
  expect(store.isBottom('further down')).toBe(true);
});

it('leaves the store as it was', () => {
  fake.add('timeline', [entry(tweet('500', { person: person('someone') })), cursorEntry('c')]);
  const before = JSON.stringify([...fake.records]);
  store.posts(['500']);
  store.isBottom('c');
  expect(JSON.stringify([...fake.records])).toBe(before);
});
