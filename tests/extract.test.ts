import { describe, expect, it } from 'vitest';
import { extractEntries, extractTweets, extractUsers, operationOf } from '../src/page/extract.ts';

// Shaped like X's 2026 GraphQL: User.legacy is gone; identity lives in core and
// relationship_perspectives.
const user = (id: string, extra: object = {}) => ({
  __typename: 'User',
  rest_id: id,
  is_blue_verified: false,
  core: { screen_name: `user${id}`, created_at: 'Mon Jan 01 00:00:00 +0000 2024' },
  relationship_perspectives: { following: true, followed_by: false },
  ...extra,
});

const tweet = (id: string, author: object, legacy: object = {}, extra: object = {}) => ({
  __typename: 'Tweet',
  rest_id: id,
  core: { user_results: { result: author } },
  legacy: {
    full_text: `tweet ${id}`,
    created_at: 'Tue Sep 22 12:00:00 +0000 2026',
    conversation_id_str: id,
    ...legacy,
  },
  ...extra,
});

describe('extractTweets', () => {
  it('reads tweets from anywhere in a timeline response', () => {
    const response = {
      data: {
        home: {
          home_timeline_urt: {
            instructions: [
              {
                type: 'TimelineAddEntries',
                entries: [
                  {
                    entryId: 'tweet-1',
                    content: { itemContent: { tweet_results: { result: tweet('1', user('10')) } } },
                  },
                ],
              },
            ],
          },
        },
      },
    };
    expect(extractTweets(response)).toEqual([
      {
        id: '1',
        authorId: '10',
        handle: 'user10',
        blueVerified: false,
        orgVerified: false,
        following: true,
        followedBy: false,
        text: 'tweet 1',
        authorCreatedAt: Date.parse('2024-01-01T00:00:00Z'),
        createdAt: Date.parse('2026-09-22T12:00:00Z'),
        conversationId: '1',
      },
    ]);
  });

  it('reads a link card, with where its t.co link really goes', () => {
    const card = (name: string) => ({
      legacy: {
        name,
        url: 'https://t.co/abc',
        binding_values: [
          { key: 'title', value: { string_value: 'A headline', type: 'STRING' } },
          { key: 'domain', value: { string_value: 'www.nytimes.com', type: 'STRING' } },
        ],
      },
    });
    const urls = [
      { url: 'https://t.co/other', expanded_url: 'https://example.com/' },
      { url: 'https://t.co/abc', expanded_url: 'https://nyti.ms/3UTZXLJ' },
    ];
    const [linked] = extractTweets(
      tweet('1', user('10'), { entities: { urls } }, { card: card('summary_large_image') }),
    );
    expect(linked?.card).toEqual({
      tco: 'https://t.co/abc',
      url: 'https://nyti.ms/3UTZXLJ',
      domain: 'www.nytimes.com',
    });

    // Polls, players and the like are cards too, but not links to an article.
    const [poll] = extractTweets(
      tweet('2', user('10'), { entities: { urls } }, { card: card('poll2choice_text_only') }),
    );
    expect(poll?.card).toBeUndefined();
    // A card whose link the post doesn't account for can't be resolved.
    const [bare] = extractTweets(tweet('3', user('10'), {}, { card: card('summary') }));
    expect(bare?.card).toBeUndefined();
  });

  it('unwraps visibility wrappers and finds reposted and quoted tweets', () => {
    const original = tweet('2', user('20', { is_blue_verified: true }));
    const quoted = tweet('3', user('30'));
    const repost = tweet('4', user('40'), { retweeted_status_result: { result: original } });
    const quote = {
      __typename: 'TweetWithVisibilityResults',
      tweet: tweet('5', user('50'), {}, { quoted_status_result: { result: quoted } }),
    };
    const byId = Object.fromEntries(extractTweets([repost, quote]).map((t) => [t.id, t]));

    expect(Object.keys(byId).sort()).toEqual(['2', '3', '4', '5']);
    expect(byId['4']?.repostOf).toBe('2');
    expect(byId['5']?.quoteOf).toBe('3');
    expect(byId['2']?.blueVerified).toBe(true);
  });

  it('leaves out what X didn’t say, and keeps an explicit no', () => {
    const facts = (extra: object) => {
      const [meta] = extractTweets(tweet('9', user('90', extra)));
      const { blueVerified, orgVerified, following, followedBy } = meta ?? {};
      return { blueVerified, orgVerified, following, followedBy };
    };
    const no = { blueVerified: false, orgVerified: false, following: false, followedBy: false };
    const nobody = { relationship_perspectives: { following: false, followed_by: false } };
    expect(facts(nobody)).toEqual(no);
    const unsaid = { is_blue_verified: undefined, relationship_perspectives: undefined };
    expect(facts(unsaid)).toEqual({});
    // Ordinary accounts have no verified_type: any word on verification settles the org check.
    expect(facts({ ...nobody, is_blue_verified: true })).toEqual({ ...no, blueVerified: true });
    const org = { verification: { verified_type: 'Government' } };
    expect(facts({ ...unsaid, ...org })).toEqual({ orgVerified: true });
  });

  it('reads how many accounts the author follows and is followed by', () => {
    const author = user('80', { relationship_counts: { following: 4200, followers: 31 } });
    expect(extractTweets(tweet('8', author))[0]).toMatchObject({
      authorFollowing: 4200,
      authorFollowers: 31,
    });
  });

  it('falls back to the pre-2026 user shape', () => {
    const oldUser = {
      __typename: 'User',
      rest_id: '60',
      legacy: {
        screen_name: 'old',
        following: false,
        followed_by: true,
        verified_type: 'Business',
        friends_count: 12,
        followers_count: 3400,
      },
    };
    const [meta] = extractTweets(tweet('6', oldUser, { in_reply_to_status_id_str: '1' }));
    expect(meta).toMatchObject({
      handle: 'old',
      following: false,
      followedBy: true,
      orgVerified: true,
      authorFollowing: 12,
      authorFollowers: 3400,
      replyToId: '1',
    });
  });

  it('prefers the full text of long posts', () => {
    const long = tweet(
      '7',
      user('70'),
      {},
      {
        note_tweet: { note_tweet_results: { result: { text: 'the whole thing' } } },
      },
    );
    expect(extractTweets(long)[0]?.text).toBe('the whole thing');
  });
});

describe('posts X sends in part', () => {
  const author = user('10', { is_blue_verified: true });
  const full = tweet('1', author, { in_reply_to_status_id_str: '5' });
  const part = {
    __typename: 'Tweet',
    rest_id: '1',
    core: {
      user_results: {
        result: { __typename: 'User', rest_id: '10', core: { screen_name: 'user10' } },
      },
    },
  };

  it('are kept with what they say, and no more', () => {
    expect(extractTweets(part)).toEqual([{ id: '1', authorId: '10', handle: 'user10', text: '' }]);
    // Without a name for the author there is nothing to go by.
    const nameless = { user_results: { result: { __typename: 'User', rest_id: '10' } } };
    expect(extractTweets({ ...part, core: nameless })).toEqual([]);
  });

  it('take nothing from a full copy in the same response, in either order', () => {
    const [alone] = extractTweets(full);
    expect(extractTweets([full, part])).toEqual([alone]);
    expect(extractTweets([part, full])).toEqual([alone]);
  });
});

describe('ads', () => {
  const quoting = tweet(
    '2',
    user('20'),
    {},
    { quoted_status_result: { result: tweet('3', user('30')) } },
  );
  const reposting = tweet('4', user('40'), {
    retweeted_status_result: { result: tweet('5', user('50')) },
  });
  const ads = (response: unknown) =>
    extractTweets(response)
      .filter((t) => t.promoted)
      .map((t) => t.id)
      .sort();

  it('are told by the timeline item around the post', () => {
    const item = (result: object) => ({ itemContent: { tweet_results: { result } } });
    const beside = (result: object) => ({
      itemContent: { promotedMetadata: { impressionId: 'a' }, tweet_results: { result } },
    });
    const entries = [
      { entryId: 'tweet-1', content: item(tweet('1', user('10'))) },
      { entryId: 'promoted-tweet-2-abc', content: item(quoting) },
      {
        entryId: 'conversationthread-6',
        content: {
          items: [
            {
              entryId: 'conversationthread-6-promoted-tweet-6-abc',
              item: item(tweet('6', user('60'))),
            },
            { entryId: 'conversationthread-6-tweet-7', item: item(tweet('7', user('70'))) },
            { entryId: 'conversationthread-6-tweet-8', item: beside(tweet('8', user('80'))) },
          ],
        },
      },
      {
        entryId: 'tweet-9',
        content: beside({
          __typename: 'TweetWithVisibilityResults',
          tweet: tweet('9', user('90')),
        }),
      },
    ];
    // Not 3: a post quoted inside an ad isn't one.
    expect(ads(entries)).toEqual(['2', '6', '8', '9']);
    // The original is what a promoted repost shows.
    expect(ads(beside(reposting))).toEqual(['4', '5']);
  });
});

describe('mentions', () => {
  it('keeps the accounts named in the text, not the ones a reply is addressed to', () => {
    // As captured live: a reply under an @bot post that also summons it.
    const summon = tweet('2', user('20'), {
      full_text: '@bot @mattyp @bot install this, I want it',
      display_text_range: [13, 41],
      entities: {
        user_mentions: [
          { id_str: '99', screen_name: 'bot', indices: [0, 4] },
          { id_str: '30', screen_name: 'mattyp', indices: [5, 12] },
          { id_str: '99', screen_name: 'bot', indices: [13, 17] },
        ],
      },
    });
    const plain = tweet('3', user('20'), {
      full_text: '@bot thanks',
      display_text_range: [5, 11],
      entities: { user_mentions: [{ id_str: '99', screen_name: 'bot', indices: [0, 4] }] },
    });
    expect(extractTweets([summon])[0]?.mentions).toEqual(['99']);
    expect(extractTweets([plain])[0]?.mentions).toBeUndefined();
  });
});

// The same facts as X's new client sends them (late 2026): snake_case around the post, and the
// post's own `legacy` split up.
describe('the new client', () => {
  const account = (id: string, extra: object = {}) => ({
    __typename: 'User',
    rest_id: id,
    core: { name: 'Someone', screen_name: `user${id}` },
    verification: { is_blue_verified: true },
    relationship_perspectives: { following: false, followed_by: true, muting: false },
    relationship_counts: { following: 12, followers: 340 },
    ...extra,
  });
  const newPost = (id: string, author: object, extra: object = {}) => ({
    __typename: 'Tweet',
    rest_id: id,
    core: { user_results: { result: author } },
    details: { full_text: `post ${id}`, created_at_ms: 1797940000000, display_text_range: [0, 6] },
    legacy: { conversation_id_str: '100', entities: {}, lang: 'en' },
    mention_entities: [],
    url_entities: [],
    ...extra,
  });
  const item = (result: object, extra: object = {}) => ({
    __typename: 'TimelineTimelineItem',
    client_event_info: { component: 'for_you_simclusters', element: 'tweet' },
    itemContent: { __typename: 'TimelineTweet', tweet_results: { result }, ...extra },
  });

  it('gives the same facts about a reply', () => {
    const reply = newPost('200', account('10'), {
      details: {
        full_text: '@author @bot look https://t.co/abc',
        created_at_ms: 1797940000000,
        display_text_range: [8, 34],
      },
      reply_to_results: { __typename: 'TweetResults', rest_id: '100' },
      reply_to_user_results: { rest_id: '20', result: { __typename: 'User', rest_id: '20' } },
      quoted_tweet_results: { rest_id: '300', result: newPost('300', account('30')) },
      mention_entities: [
        { id_str: '20', indices: [0, 7], screen_name: 'author' },
        { id_str: '99', indices: [8, 12], screen_name: 'bot' },
      ],
      url_entities: [{ url: 'https://t.co/abc', expanded_url: 'https://example.com/a' }],
      card: {
        legacy: {
          name: 'summary',
          url: 'https://t.co/abc',
          binding_values: [{ key: 'domain', value: { string_value: 'example.com' } }],
        },
      },
    });
    const found = extractTweets(item(reply));
    expect(found.map((t) => t.id).sort()).toEqual(['200', '300']);
    expect(found.find((t) => t.id === '200')).toEqual({
      id: '200',
      authorId: '10',
      handle: 'user10',
      blueVerified: true,
      orgVerified: false,
      following: false,
      followedBy: true,
      authorFollowing: 12,
      authorFollowers: 340,
      createdAt: 1797940000000,
      conversationId: '100',
      replyToId: '100',
      replyToUserId: '20',
      quoteOf: '300',
      mentions: ['99'],
      card: { tco: 'https://t.co/abc', url: 'https://example.com/a', domain: 'example.com' },
      text: '@author @bot look https://t.co/abc',
    });
  });

  it('gives a gold check, a repost and a long post’s whole text', () => {
    const verification = { is_blue_verified: false, verified_type: 'Business' };
    const original = newPost('400', account('40', { verification }), {
      note_tweet: { note_tweet_results: { result: { text: 'the whole of the post' } } },
    });
    const holder = { rest_id: '400', result: original };
    const repost = newPost('401', account('41'), { legacy: { retweeted_status_results: holder } });
    const byId = Object.fromEntries(extractTweets(item(repost)).map((t) => [t.id, t]));
    expect(byId['401']?.repostOf).toBe('400');
    expect(byId['400']).toMatchObject({
      blueVerified: false,
      orgVerified: true,
      text: 'the whole of the post',
    });
  });

  it('claims no mention when X didn’t say where a post’s own text starts', () => {
    const part = newPost('500', account('50'), {
      details: { full_text: '@bot thanks' },
      mention_entities: [{ id_str: '99', indices: [0, 4], screen_name: 'bot' }],
    });
    expect(extractTweets(part)[0]?.mentions).toBeUndefined();
  });

  it('marks ads the same way', () => {
    const entries = [
      {
        entry_id: 'conversationthread-1',
        content: {
          items: [
            { entry_id: 'conversationthread-1-tweet-1', item: item(newPost('1', account('10'))) },
            {
              entry_id: 'conversationthread-1-promoted-tweet-2-abc',
              item: item(newPost('2', account('20'))),
            },
          ],
        },
      },
      {
        entry_id: 'tweet-3',
        content: item(newPost('3', account('30')), { promotedMetadata: { impression_id: 'a' } }),
      },
    ];
    const ads = extractTweets(entries).filter((t) => t.promoted);
    expect(ads.map((t) => t.id).sort()).toEqual(['2', '3']);
  });

  it('gives timeline entries with what put them there', () => {
    const id = '2102856251558527162';
    const [entry] = extractEntries([
      { entry_id: `tweet-${id}`, content: item(newPost(id, account('10'))) },
      { entry_id: 'cursor-bottom-1', content: { cursor_type: 'Bottom', value: 'abc' } },
    ]);
    expect(entry).toEqual({
      time: Date.parse('2026-09-23T20:22:54.208Z'),
      ids: [id],
      source: 'for_you_simclusters',
    });
  });

  it('gives an account’s age by its id when it leaves the date out', () => {
    const [young] = extractUsers(account('2102856251558527162'));
    expect(young?.createdAt).toBe(Date.parse('2026-09-23T20:22:54.208Z'));
    const core = { screen_name: 'dated', created_at_ms: 1700000000000 };
    expect(extractUsers(account('2102856251558527162', { core }))[0]?.createdAt).toBe(
      1700000000000,
    );
    expect(extractUsers(account('123456789'))[0]?.createdAt).toBeUndefined();
  });
});

describe('extractUsers', () => {
  it('reads the account X looks up for a hover card', () => {
    // As captured live from UserByScreenName, 2026-11-11.
    const response = {
      data: {
        user: {
          result: {
            __typename: 'User',
            rest_id: '1720665183188922368',
            core: { created_at: 'Sat Nov 04 04:52:34 +0000 2023', screen_name: 'grok' },
            relationship_counts: { followers: 9372988, following: 4 },
            relationship_perspectives: { followed_by: false, following: true },
          },
        },
      },
    };
    expect(extractUsers(response)).toEqual([
      {
        id: '1720665183188922368',
        handle: 'grok',
        createdAt: Date.parse('2023-11-04T04:52:34Z'),
        following: 4,
        followers: 9372988,
        followedBy: false,
      },
    ]);
  });

  it("reads a post's view count, which X sends as digits in a string", () => {
    const views = (extra: object) => extractTweets([tweet('1', user('10'), {}, extra)])[0]?.views;
    expect(views({ views: { count: '58154', state: 'EnabledWithCount' } })).toBe(58154);
    expect(views({ views: { count: 12 } })).toBe(12);
    expect(views({ views: { state: 'Enabled' } })).toBeUndefined();
    expect(views({ views: { count: 'many' } })).toBeUndefined();
    expect(views({})).toBeUndefined();
  });

  it('reads where an account says it is, in either shape, and nothing from an empty one', () => {
    const where = (extra: object) => extractUsers([tweet('1', user('10', extra))])[0]?.location;
    expect(where({ location: { location: ' Austin, TX ' } })).toBe('Austin, TX');
    expect(where({ legacy: { screen_name: 'user10', location: 'Hungary' } })).toBe('Hungary');
    expect(where({ location: { location: '' } })).toBeUndefined();
    expect(where({})).toBeUndefined();
  });

  it('finds post authors, keeping what a thinner copy of the same account leaves out', () => {
    const full = user('10', { relationship_counts: { following: 5, followers: 9 } });
    const thin = { __typename: 'User', rest_id: '10', core: { screen_name: 'user10' } };
    expect(extractUsers([tweet('1', full), tweet('2', thin)])).toEqual([
      {
        id: '10',
        handle: 'user10',
        createdAt: Date.parse('2024-01-01T00:00:00Z'),
        following: 5,
        followers: 9,
        followedBy: false,
      },
    ]);
  });
});

describe('extractEntries', () => {
  it('reads what put each entry in the timeline', () => {
    // For you names the recommender on the entry; a repost stands for the original too.
    const entry = (id: string, component: string | undefined, result: object) => ({
      entryId: `tweet-${id}`,
      content: {
        ...(component && { clientEventInfo: { component } }),
        itemContent: { tweet_results: { result } },
      },
    });
    const repost = tweet('4', user('40'), {
      retweeted_status_result: { result: tweet('3', user('30')) },
    });
    const entries = extractEntries([
      entry('1', 'for_you_simclusters', tweet('1', user('10'))),
      entry('2', undefined, tweet('2', user('20'))),
      entry('4', 'for_you_in_network', repost),
    ]);
    const sources = Object.fromEntries(entries.flatMap((e) => e.ids.map((id) => [id, e.source])));
    expect(sources).toEqual({
      '1': 'for_you_simclusters',
      '2': undefined,
      '3': 'for_you_in_network',
      '4': 'for_you_in_network',
    });
  });
});

describe('operationOf', () => {
  it('reads the operation name from a GraphQL URL', () => {
    expect(
      operationOf('https://x.com/i/api/graphql/abc123/HomeLatestTimeline?variables=%7B%7D'),
    ).toBe('HomeLatestTimeline');
    expect(operationOf('https://x.com/home')).toBeUndefined();
  });
});
