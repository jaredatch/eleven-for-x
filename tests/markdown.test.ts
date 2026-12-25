import { describe, expect, it, vi } from 'vitest';
import { events, type MarkdownAsk, receive, send } from '../src/core/bridge.ts';
import { registerJudge, restore } from '../src/core/collapse.ts';
import { h } from '../src/core/dom.ts';
import type { FeatureContext } from '../src/core/feature.ts';
import { fileName, formatDate, formatNumber, formatReplies } from '../src/core/markdown.ts';
import { addTweets } from '../src/core/tweets.ts';
import markdownFeature from '../src/features/markdown/index.ts';
import { articleBody, extractPosts, PostStore, postFrom } from '../src/page/posts.ts';
import { SHARE_ICON } from '../src/x/selectors.ts';

const user = (id: string, extra: object = {}) => ({
  __typename: 'User',
  rest_id: id,
  is_blue_verified: false,
  core: { screen_name: `user${id}`, name: `User ${id}` },
  ...extra,
});

const tweet = (id: string, author: object, legacy: object = {}, extra: object = {}) => ({
  __typename: 'Tweet',
  rest_id: id,
  core: { user_results: { result: author } },
  legacy: {
    full_text: `post ${id}`,
    created_at: 'Tue Sep 22 12:00:00 +0000 2026',
    entities: {},
    ...legacy,
  },
  ...extra,
});

const when = formatDate(Date.parse('Tue Sep 22 12:00:00 +0000 2026'));
const store = (...tweets: object[]) => {
  const posts = new PostStore();
  posts.add(extractPosts(tweets));
  return posts;
};

describe('a post’s text', () => {
  it('links mentions, hashtags and addresses, counting positions in code points', () => {
    const text = '🙂 hi @bob see #News at https://t.co/abc &amp; more';
    const at = (part: string) => {
      const start = [...text.slice(0, text.indexOf(part))].length;
      return [start, start + [...part].length];
    };
    const post = postFrom(
      tweet('1', user('10'), {
        full_text: text,
        entities: {
          user_mentions: [{ screen_name: 'bob', indices: at('@bob') }],
          hashtags: [{ text: 'News', indices: at('#News') }],
          urls: [
            {
              url: 'https://t.co/abc',
              expanded_url: 'https://example.com/a/long/path',
              display_url: 'example.com/a/long…',
              indices: at('https://t.co/abc'),
            },
          ],
        },
      }),
    );
    expect(post?.text).toBe(
      '🙂 hi [@bob](https://x.com/bob) see [#News](https://x.com/hashtag/News) at [example.com/a/long…](https://example.com/a/long/path) & more',
    );
  });

  it('leaves out the handles a reply starts with and the link to attached media', () => {
    const post = postFrom(
      tweet('1', user('10'), {
        full_text: '@bob agreed https://t.co/pic',
        display_text_range: [5, 11],
        entities: { user_mentions: [{ screen_name: 'bob', indices: [0, 4] }] },
        extended_entities: {
          media: [
            {
              type: 'photo',
              media_url_https: 'https://pbs.twimg.com/media/a.jpg',
              ext_alt_text: 'A cat',
            },
            {
              type: 'video',
              media_url_https: 'https://pbs.twimg.com/thumb.jpg',
              video_info: {
                variants: [
                  { content_type: 'application/x-mpegURL', url: 'https://video/x.m3u8' },
                  { content_type: 'video/mp4', bitrate: 100, url: 'https://video/low.mp4' },
                  { content_type: 'video/mp4', bitrate: 900, url: 'https://video/high.mp4' },
                ],
              },
            },
          ],
        },
      }),
    );
    expect(post?.text).toBe('agreed');
    expect(post?.media).toEqual([
      { type: 'photo', url: 'https://pbs.twimg.com/media/a.jpg', alt: 'A cat' },
      { type: 'video', url: 'https://video/high.mp4' },
    ]);
  });

  it('uses a long post’s whole text, with its bold and italics', () => {
    const post = postFrom(
      tweet(
        '1',
        user('10'),
        { full_text: 'A bold claim…' },
        {
          note_tweet: {
            note_tweet_results: {
              result: {
                text: 'A bold claim and a slanted one, in full.',
                entity_set: {},
                richtext: {
                  richtext_tags: [
                    { from_index: 2, to_index: 7, richtext_types: ['Bold'] },
                    { from_index: 19, to_index: 26, richtext_types: ['Italic'] },
                  ],
                },
              },
            },
          },
        },
      ),
    );
    expect(post?.text).toBe('A **bold** claim and a *slanted* one, in full.');
  });
});

describe('Markdown for a post', () => {
  it('writes the card, quoted post, Community Note and counts under the text', () => {
    const quoted = tweet('2', user('20', { is_blue_verified: true }), {
      full_text: 'first\n\nsecond',
    });
    const posts = store(
      tweet(
        '1',
        user('10', { is_blue_verified: true }),
        {
          full_text: 'Read this https://t.co/card https://t.co/quote',
          display_text_range: [0, 27],
          entities: {
            urls: [
              {
                url: 'https://t.co/card',
                expanded_url: 'https://example.com/story',
                display_url: 'example.com/story',
                indices: [10, 27],
              },
              {
                url: 'https://t.co/quote',
                expanded_url: 'https://x.com/user20/status/2',
                display_url: 'x.com/user20/status/2',
                indices: [28, 46],
              },
            ],
          },
          quoted_status_permalink: { url: 'https://t.co/quote' },
          reply_count: 3,
          retweet_count: 1500,
          favorite_count: 2_000_000,
          bookmark_count: 0,
        },
        {
          views: { count: '12345' },
          quoted_status_result: { result: quoted },
          card: {
            legacy: {
              url: 'https://t.co/card',
              name: 'summary_large_image',
              binding_values: [
                { key: 'title', value: { string_value: 'A [big] story' } },
                { key: 'domain', value: { string_value: 'example.com' } },
                {
                  key: 'thumbnail_image_original',
                  value: { image_value: { url: 'https://img/card.jpg' } },
                },
              ],
            },
          },
          birdwatch_pivot: {
            subtitle: {
              text: 'Not so. example.com/source',
              entities: [{ fromIndex: 8, toIndex: 26, ref: { url: 'https://example.com/source' } }],
            },
          },
        },
      ),
    );
    expect(posts.answer('1', undefined, true)?.markdown).toBe(
      [
        '## @user10 (User 10 ✓)',
        `*Posted: [${when}](https://x.com/user10/status/1)*`,
        '',
        'Read this',
        '',
        '🔗 [**A \\[big\\] story**](https://example.com/story) — example.com',
        '',
        '![A \\[big\\] story](https://img/card.jpg)',
        '',
        '> **@user20** (User 20)',
        `> *[${when}](https://x.com/user20/status/2)*`,
        '>',
        '> first',
        '>',
        '> second',
        '',
        '> 👥 **Community Note**',
        '>',
        '> Not so. [example.com/source](https://example.com/source)',
        '',
        '💬 3  🔁 1.5K  ❤️ 2M  👁 12.3K',
        '',
      ].join('\n'),
    );
  });

  it('names the file after who posted and when', () => {
    const post = postFrom(tweet('1', user('10')));
    expect(post && fileName('post', post)).toMatch(/^X post by @user10 2026-09-2\d\.md$/);
  });

  it('shortens counts the way X does', () => {
    expect([999, 1000, 1234, 1_000_000, 2_540_000].map(formatNumber)).toEqual([
      '999',
      '1K',
      '1.2K',
      '1M',
      '2.5M',
    ]);
  });
});

describe('threads', () => {
  const author = user('10');
  const thread = [
    tweet('100', author),
    tweet('101', author, { in_reply_to_status_id_str: '100', in_reply_to_user_id_str: '10' }),
    tweet('102', author, { in_reply_to_status_id_str: '101', in_reply_to_user_id_str: '10' }),
    // Someone else's reply, and the author answering it: not part of the thread.
    tweet('103', user('20'), { in_reply_to_status_id_str: '100', in_reply_to_user_id_str: '10' }),
    tweet('104', author, { in_reply_to_status_id_str: '103', in_reply_to_user_id_str: '20' }),
    // A second, later reply by the author to their own first post: the earlier one continues.
    tweet('105', author, { in_reply_to_status_id_str: '100', in_reply_to_user_id_str: '10' }),
  ];

  it('follows the author’s own replies, from any post in the run', () => {
    const posts = store(...thread);
    expect(posts.thread('101').map((p) => p.id)).toEqual(['100', '101', '102']);
    expect(posts.thread('104').map((p) => p.id)).toEqual(['104']);
  });

  it('gives the thread from the post the page is about, and one post from any other', () => {
    const posts = store(...thread);
    expect(posts.answer('100', '100', false)).toEqual({ kind: 'thread', count: 3 });
    expect(posts.answer('101', '100', false)).toEqual({ kind: 'post', count: 1 });
    expect(posts.answer('100', undefined, false)).toEqual({ kind: 'post', count: 1 });
    expect(posts.answer('999', '999', false)).toBeUndefined();
    const built = posts.answer('100', '100', true);
    expect(built?.markdown?.match(/^## @user10/gm)).toHaveLength(3);
    // A rule between posts, none after the last.
    expect(built?.markdown?.match(/^---$/gm)).toHaveLength(2);
    expect(built?.markdown?.endsWith('post 102\n')).toBe(true);
    expect(built?.fileName).toMatch(/^X thread by @user10 /);
  });

  it('says so when X had not loaded the whole thread', () => {
    const early = store(thread[1] as object, thread[2] as object);
    expect(early.answer('101', '101', true)?.partial).toContain('earlier ones are missing');

    const cut = new PostStore();
    cut.add(
      extractPosts({
        entryId: 'conversationthread-100',
        items: [
          { item: { itemContent: { tweet_results: { result: thread[0] } } } },
          { item: { itemContent: { tweet_results: { result: thread[1] } } } },
          { item: { itemContent: { cursorType: 'ShowMore', value: 'abc' } } },
        ],
      }),
    );
    const answer = cut.answer('100', '100', true);
    expect(answer?.partial).toContain('scroll to load the rest');
    expect(answer?.markdown?.endsWith(`\n\n---\n\n*${answer.partial}*\n`)).toBe(true);
  });
});

describe('articles', () => {
  const article = {
    title: 'How it works',
    preview_text: 'Opening lines',
    cover_media: { media_info: { original_img_url: 'https://img/cover.jpg' } },
    media_entities: [{ media_id: '77', media_info: { original_img_url: 'https://img/77.jpg' } }],
    content_state: {
      blocks: [
        { type: 'header-one', text: 'Start', inlineStyleRanges: [], entityRanges: [] },
        {
          type: 'unstyled',
          text: 'Try the app free today',
          inlineStyleRanges: [{ offset: 4, length: 12, style: 'Bold' }],
          entityRanges: [{ key: 1, offset: 8, length: 3 }],
        },
        { type: 'unstyled', text: '', inlineStyleRanges: [], entityRanges: [] },
        { type: 'unordered-list-item', text: 'one', inlineStyleRanges: [], entityRanges: [] },
        { type: 'unordered-list-item', text: 'two', inlineStyleRanges: [], entityRanges: [] },
        { type: 'ordered-list-item', text: 'first', inlineStyleRanges: [], entityRanges: [] },
        { type: 'ordered-list-item', text: 'second', inlineStyleRanges: [], entityRanges: [] },
        {
          type: 'atomic',
          text: ' ',
          inlineStyleRanges: [],
          entityRanges: [{ key: 0, offset: 0, length: 1 }],
        },
        {
          type: 'atomic',
          text: ' ',
          inlineStyleRanges: [],
          entityRanges: [{ key: 2, offset: 0, length: 1 }],
        },
        {
          type: 'unstyled',
          text: 'See example.com now',
          data: { urls: [{ fromIndex: 4, toIndex: 15, text: 'example.com' }] },
          inlineStyleRanges: [],
          entityRanges: [],
        },
      ],
      entityMap: [
        { key: '0', value: { type: 'MEDIA', data: { mediaItems: [{ mediaId: '77' }] } } },
        { key: '1', value: { type: 'LINK', data: { url: 'https://app.example' } } },
        { key: '2', value: { type: 'MARKDOWN', data: { markdown: '```\ncode\n```' } } },
      ],
    },
  };

  it('writes an article’s blocks as Markdown', () => {
    expect(articleBody(article)).toBe(
      [
        '## Start',
        '',
        'Try **the [app](https://app.example) free** today',
        '',
        '- one',
        '- two',
        '',
        '1. first',
        '2. second',
        '',
        '![Image](https://img/77.jpg)',
        '',
        '```\ncode\n```',
        '',
        'See [example.com](https://example.com) now',
      ].join('\n'),
    );
  });

  it('gives the whole article, and keeps its body when a thinner copy arrives', () => {
    const full = tweet(
      '1',
      user('10'),
      { full_text: 'https://t.co/art' },
      { article: { article_results: { result: article } } },
    );
    const { content_state: _, ...thin } = article;
    const posts = store(full);
    posts.add(
      extractPosts(tweet('1', user('10'), {}, { article: { article_results: { result: thin } } })),
    );
    const answer = posts.answer('1', undefined, true);
    expect(answer).toMatchObject({ kind: 'article', fileName: 'How it works.md' });
    expect(answer?.partial).toBeUndefined();
    expect(answer?.markdown).toContain('# How it works\n\n## @user10 (User 10)\n*Published: [');
    expect(answer?.markdown).toContain('![Cover](https://img/cover.jpg)\n\n## Start');
  });

  it('keeps the full article when a quote with its preview appears earlier in the response', () => {
    const { content_state: _, ...thin } = article;
    const preview = tweet(
      '1',
      user('10'),
      { full_text: 'https://t.co/art' },
      { article: { article_results: { result: thin } } },
    );
    const quoting = tweet(
      '2',
      user('20'),
      { full_text: 'Read this' },
      { quoted_status_result: { result: preview } },
    );
    const full = tweet(
      '1',
      user('10'),
      { full_text: 'https://t.co/art' },
      { article: { article_results: { result: article } } },
    );
    const posts = store(quoting, full);
    const answer = posts.answer('1', undefined, true);
    expect(answer?.partial).toBeUndefined();
    expect(answer?.markdown).toContain('![Cover](https://img/cover.jpg)\n\n## Start');
  });

  it('says when only the opening lines are known', () => {
    const { content_state: _, ...thin } = article;
    const posts = store(
      tweet('1', user('10'), {}, { article: { article_results: { result: thin } } }),
    );
    const answer = posts.answer('1', undefined, true);
    expect(answer?.partial).toContain('open the article');
    expect(answer?.markdown).toContain('Opening lines');
  });
});

describe('reply module extraction', () => {
  const item = (t: object, extra: object = {}, itemExtra: object = {}) => ({
    ...itemExtra,
    item: {
      itemContent: {
        tweet_results: { result: t },
        tweetDisplayType: 'Tweet',
        ...extra,
      },
    },
  });
  const mod = (id: string, items: object[]) => ({
    entryId: `conversationthread-${id}`,
    content: { entryType: 'TimelineTimelineModule', displayType: 'VerticalConversation', items },
  });
  const detail = (entries: object[], extraInstructions: object[] = []) => ({
    data: {
      threaded_conversation_with_injections_v2: {
        instructions: [
          { type: 'TimelineClearCache' },
          { type: 'TimelineAddEntries', entries },
          ...extraInstructions,
          { type: 'TimelineTerminateTimeline' },
        ],
      },
    },
  });
  const focalEntry = (t: { rest_id: string }) => ({
    entryId: `tweet-${t.rest_id}`,
    content: {
      entryType: 'TimelineTimelineItem',
      itemContent: { tweet_results: { result: t } },
    },
  });

  const author = user('10');
  const root = tweet('100', author, { reply_count: 135 });
  const r1 = tweet('201', user('21'), { in_reply_to_status_id_str: '100' });
  const r1Answer = tweet('202', author, { in_reply_to_status_id_str: '201' });
  const r2 = tweet('203', user('22'), { in_reply_to_status_id_str: '100' });
  const r3 = tweet('204', user('23'), { in_reply_to_status_id_str: '100' });
  const ad1 = tweet('901', user('99'), { in_reply_to_status_id_str: '100' });
  const ad2 = tweet('902', user('98'), { in_reply_to_status_id_str: '100' });

  it('keeps modules in response order and drops ads marked either way', () => {
    const posts = new PostStore();
    posts.add(
      extractPosts(
        detail([
          focalEntry(root),
          mod('1', [item(r1), item(r1Answer)]),
          // Ad marked with promotedMetadata on the item.
          mod('2', [item(ad1, { promotedMetadata: { impressionId: 'imp-1' } })]),
          mod('3', [item(r2)]),
          // Ad marked with promoted-tweet in the module entry id.
          {
            entryId: 'conversationthread-4-promoted-tweet-902',
            content: { entryType: 'TimelineTimelineModule', items: [item(ad2)] },
          },
          // Mixed module: real top reply stays, promoted-tweet answer is dropped.
          mod('5', [
            item(r3),
            item(ad2, {}, { entryId: 'conversationthread-5-promoted-tweet-902' }),
          ]),
        ]),
      ),
    );
    expect(posts.answer('100', '100', false)?.replies).toEqual([['201', '202'], ['203'], ['204']]);
  });

  it('excludes ads from both replyModules and thread(), and removes a stored module that arrives again with no eligible posts', () => {
    const authorAd1 = tweet('101', author, {
      full_text: 'Promoted by author (metadata)',
      in_reply_to_status_id_str: '100',
      in_reply_to_user_id_str: '10',
    });
    const authorAd2 = tweet('102', author, {
      full_text: 'Promoted by author (entryId)',
      in_reply_to_status_id_str: '100',
      in_reply_to_user_id_str: '10',
    });
    const posts = new PostStore();
    posts.add(
      extractPosts(
        detail([
          focalEntry(root),
          mod('ad-meta', [item(authorAd1, { promotedMetadata: { impressionId: 'imp-a1' } })]),
          {
            entryId: 'conversationthread-ad-entry-promoted-tweet-102',
            content: { entryType: 'TimelineTimelineModule', items: [item(authorAd2)] },
          },
          mod('1', [item(r1)]),
          mod('2', [item(r2)]),
        ]),
      ),
    );
    expect(posts.thread('100').map((p) => p.id)).toEqual(['100']);
    expect(posts.answer('100', '100', false)).toEqual({
      kind: 'post',
      count: 1,
      replies: [['201'], ['203']],
    });
    const plain = posts.answer('100', '100', true);
    expect(plain?.markdown).not.toContain('Promoted by author');

    // Module '1' arrives again with only an ad (no eligible posts): removed rather than kept stale.
    posts.add(
      extractPosts(
        detail([mod('1', [item(ad1, { promotedMetadata: { impressionId: 'imp-replace' } })])]),
      ),
    );
    expect(posts.replyModules('100')).toEqual([['203']]);

    // Module '2' arrives again empty: also removed.
    posts.add(extractPosts(detail([mod('2', [])])));
    expect(posts.replyModules('100')).toEqual([]);
  });

  it('removes posts from the author’s own thread and drops modules whose top reply is in the thread', () => {
    const t2 = tweet('101', author, {
      in_reply_to_status_id_str: '100',
      in_reply_to_user_id_str: '10',
    });
    const t3 = tweet('102', author, {
      in_reply_to_status_id_str: '101',
      in_reply_to_user_id_str: '10',
    });
    const nonAuthorAnswer = tweet('209', user('29'), { in_reply_to_status_id_str: '102' });
    const posts = new PostStore();
    posts.add(
      extractPosts(
        detail([
          focalEntry(root),
          // Even with a non-author answer inside, the module's top reply is in the thread -> dropped.
          mod('thread', [item(t2), item(t3), item(nonAuthorAnswer)]),
          mod('r1', [item(r1)]),
        ]),
      ),
    );
    expect(posts.answer('100', '100', false)).toEqual({
      kind: 'thread',
      count: 3,
      replies: [['201']],
    });
  });

  it('keeps parent replies when opening a reply’s own page, and replaces only when a fresh response carries replies for that post', () => {
    const r1More = tweet('205', user('21'), { in_reply_to_status_id_str: '202' });
    const r4 = tweet('206', user('24'), { in_reply_to_status_id_str: '100' });
    const subReply = tweet('301', user('31'), { in_reply_to_status_id_str: '201' });
    const posts = new PostStore();

    // First page for parent 100.
    posts.add(
      extractPosts(
        detail([focalEntry(root), mod('1', [item(r1), item(r1Answer)]), mod('2', [item(r2)])]),
      ),
    );
    expect(posts.answer('100', '100', false)?.replies).toEqual([['201', '202'], ['203']]);

    // Opening reply 201 sends tweet-100, tweet-201, and a bottom cursor (no modules for 100):
    // parent 100's replies must stay intact.
    posts.add(
      extractPosts(
        detail([
          focalEntry(root),
          focalEntry(r1),
          { entryId: 'cursor-bottom-1', content: { cursorType: 'Bottom', value: 'c' } },
        ]),
      ),
    );
    expect(posts.answer('100', '100', false)?.replies).toEqual([['201', '202'], ['203']]);

    // Opening reply 201 with replies for 201 still leaves parent 100's replies intact.
    posts.add(
      extractPosts(detail([focalEntry(root), focalEntry(r1), mod('sub', [item(subReply)])])),
    );
    expect(posts.answer('100', '100', false)?.replies).toEqual([['201', '202'], ['203']]);
    expect(posts.answer('201', '201', false)?.replies).toEqual([['301']]);

    // Show replies inside module 1 via TimelineAddToModule (also drops an ad item).
    posts.add(
      extractPosts({
        data: {
          threaded_conversation_with_injections_v2: {
            instructions: [
              {
                type: 'TimelineAddToModule',
                moduleEntryId: 'conversationthread-1',
                moduleItems: [
                  item(r1More),
                  item(ad1, { promotedMetadata: { impressionId: 'imp-2' } }),
                ],
              },
            ],
          },
        },
      }),
    );
    expect(posts.answer('100', '100', false)?.replies).toEqual([['201', '202', '205'], ['203']]);

    // Page 2 appends without clearing page 1; a module seen again replaces itself in place.
    posts.add(extractPosts(detail([mod('2', [item(r2)]), mod('3', [item(r3)])])));
    expect(posts.answer('100', '100', false)?.replies).toEqual([
      ['201', '202', '205'],
      ['203'],
      ['204'],
    ]);

    // A HomeTimeline response carrying tweet-100 does not wipe 100's replies.
    posts.add(
      extractPosts({
        data: {
          home: {
            home_timeline_urt: {
              instructions: [{ type: 'TimelineAddEntries', entries: [focalEntry(root)] }],
            },
          },
        },
      }),
    );
    expect(posts.answer('100', '100', false)?.replies).toEqual([
      ['201', '202', '205'],
      ['203'],
      ['204'],
    ]);

    // Revisit (fresh first page carrying tweet-100 AND a reply module attaching to 100) replaces.
    posts.add(extractPosts(detail([focalEntry(root), mod('4', [item(r4)])])));
    expect(posts.answer('100', '100', false)?.replies).toEqual([['206']]);
  });

  it('never promotes an answer to a top-level reply when the top reply is unparsed, invalid, ad, or evicted', () => {
    const unparsedTop = {
      __typename: 'Tweet',
      rest_id: '250',
      // Missing core/user_results so postFrom returns undefined.
      legacy: { full_text: 'unparsed', in_reply_to_status_id_str: '100' },
    };
    const answerToUnparsed = tweet('251', user('25'), { in_reply_to_status_id_str: '250' });
    const badIdTop = tweet('not-digits', user('26'), { in_reply_to_status_id_str: '100' });
    const answerToBadId = tweet('252', user('27'), { in_reply_to_status_id_str: 'not-digits' });
    const tombstone = { __typename: 'TweetTombstone', rest_id: '253' };
    const answerToTombstone = tweet('254', user('28'), { in_reply_to_status_id_str: '253' });
    const answerToAd = tweet('255', user('29'), { in_reply_to_status_id_str: '901' });

    const posts = new PostStore();
    posts.add(
      extractPosts(
        detail([
          focalEntry(root),
          mod('unparsed', [item(unparsedTop), item(answerToUnparsed)]),
          mod('bad-id', [item(badIdTop), item(answerToBadId)]),
          mod('tombstone', [item(tombstone), item(answerToTombstone)]),
          mod('ad-top', [
            item(ad1, { promotedMetadata: { impressionId: 'imp-top' } }),
            item(answerToAd),
          ]),
          // Bad answer item inside a valid module is skipped while valid top and answer stay.
          mod('ok', [item(r1), item(badIdTop), item(r1Answer)]),
        ]),
      ),
    );
    expect(posts.replyModules('100')).toEqual([['201', '202']]);
    expect(posts.replyModules('250')).toEqual([]);

    // Evicting the module's first post drops the whole module even when the answer survives.
    const small = new PostStore(3);
    small.add(extractPosts(detail([focalEntry(root), mod('1', [item(r1), item(r1Answer)])])));
    // Refresh root and r1Answer so r1 ('201') is oldest and evicted first.
    small.add(extractPosts([r1Answer, root]));
    expect(small.replyModules('100')).toEqual([['201', '202']]);
    small.add(extractPosts([tweet('501', user('51'))]));
    expect(small.get('201')).toBeUndefined();
    expect(small.get('202')).toBeDefined();
    expect(small.get('100')).toBeDefined();
    expect(small.replyModules('100')).toEqual([]);
  });

  it('bounds stored replies when posts are evicted from the store', () => {
    const posts = new PostStore(3);
    posts.add(extractPosts(detail([focalEntry(root), mod('1', [item(r1)]), mod('2', [item(r2)])])));
    expect(posts.answer('100', '100', false)?.replies).toEqual([['201'], ['203']]);

    // Adding more posts evicts root and earlier replies; nothing stale remains.
    posts.add(
      extractPosts([tweet('501', user('51')), tweet('502', user('52')), tweet('503', user('53'))]),
    );
    expect(posts.replyModules('100')).toEqual([]);
  });

  it('gives no replies and never throws on malformed input', () => {
    const posts = new PostStore();
    for (const bad of [
      null,
      undefined,
      'string',
      42,
      { data: { threaded_conversation_with_injections_v2: { instructions: 'nope' } } },
      { entryId: 'conversationthread-1', content: { items: [null, 123, { item: 'bad' }] } },
      { type: 'TimelineAddToModule', moduleEntryId: 'conversationthread-1', moduleItems: null },
    ]) {
      expect(() => posts.add(extractPosts(bad))).not.toThrow();
    }
    posts.add(extractPosts(root));
    expect(posts.answer('100', '100', false)).toEqual({ kind: 'post', count: 1 });
  });
});

describe('Markdown with replies', () => {
  const item = (t: object) => ({
    item: { itemContent: { tweet_results: { result: t }, tweetDisplayType: 'Tweet' } },
  });
  const mod = (id: string, items: object[]) => ({
    entryId: `conversationthread-${id}`,
    content: { entryType: 'TimelineTimelineModule', displayType: 'VerticalConversation', items },
  });
  const detail = (entries: object[]) => ({
    data: {
      threaded_conversation_with_injections_v2: {
        instructions: [{ type: 'TimelineAddEntries', entries }],
      },
    },
  });
  const focalEntry = (t: { rest_id: string }) => ({
    entryId: `tweet-${t.rest_id}`,
    content: { entryType: 'TimelineTimelineItem', itemContent: { tweet_results: { result: t } } },
  });

  const author = user('10', {
    is_blue_verified: true,
    core: { screen_name: 'TomasMann1878', name: 'Tomas Mann' },
  });
  const hnshah = user('21', {
    is_blue_verified: true,
    core: { screen_name: 'hnshah', name: 'Hiten Shah' },
  });
  const imkhang = user('22', {
    is_blue_verified: false,
    core: { screen_name: 'imkhang', name: 'Khang' },
  });
  const quotedUser = user('30', {
    is_blue_verified: false,
    core: { screen_name: 'carol', name: 'Carol' },
  });

  it('formats a post with replies, answers, quotes inside answers, and leaves plain output unchanged', () => {
    const root = tweet('100', author, {
      full_text: 'Main post',
      reply_count: 135,
      favorite_count: 50,
    });
    const r1 = tweet('201', hnshah, {
      full_text: 'How did you land on pricing?',
      in_reply_to_status_id_str: '100',
      favorite_count: 12,
    });
    const q = tweet('300', quotedUser, { full_text: 'Pricing note' });
    const a1 = tweet(
      '202',
      author,
      {
        full_text: 'Ran three tiers for a month and kept the one people picked. https://t.co/q',
        display_text_range: [0, 59],
        in_reply_to_status_id_str: '201',
        favorite_count: 40,
        quoted_status_permalink: { url: 'https://t.co/q' },
        entities: {
          urls: [
            {
              url: 'https://t.co/q',
              expanded_url: 'https://x.com/carol/status/300',
              display_url: 'x.com/carol/status/300',
              indices: [60, 74],
            },
          ],
        },
      },
      { quoted_status_result: { result: q } },
    );
    const a2 = tweet('203', hnshah, {
      full_text: 'Makes sense.',
      in_reply_to_status_id_str: '202',
    });
    const r2 = tweet('204', imkhang, {
      full_text: 'Great breakdown.',
      in_reply_to_status_id_str: '100',
    });
    const rFiltered = tweet('205', user('99'), {
      full_text: 'Buy crypto',
      in_reply_to_status_id_str: '100',
    });

    const posts = new PostStore();
    posts.add(
      extractPosts(
        detail([
          focalEntry(root),
          mod('1', [item(r1), item(a1), item(a2)]),
          mod('2', [item(r2)]),
          mod('3', [item(rFiltered)]),
        ]),
      ),
    );

    // Plain output is byte-for-byte unchanged even when replies are stored.
    const plain = posts.answer('100', '100', true);
    expect(plain?.markdown).toBe(
      [
        '## @TomasMann1878 (Tomas Mann ✓)',
        `*Posted: [${when}](https://x.com/TomasMann1878/status/100)*`,
        '',
        'Main post',
        '',
        '💬 135  ❤️ 50',
        '',
      ].join('\n'),
    );
    expect(plain?.fileName).toMatch(/^X post by @TomasMann1878 2026-09-2\d\.md$/);

    const built = posts.answer('100', '100', true, { replies: true, skip: ['205'] });
    expect(built?.replyCount).toBe(2);
    expect(built?.fileName).toMatch(/^X post by @TomasMann1878 2026-09-2\d with replies\.md$/);
    expect(built?.markdown).toBe(
      [
        '## @TomasMann1878 (Tomas Mann ✓)',
        `*Posted: [${when}](https://x.com/TomasMann1878/status/100)*`,
        '',
        'Main post',
        '',
        '💬 135  ❤️ 50',
        '',
        '---',
        '',
        '## Replies',
        '',
        "*2 of 135 replies, in X's order. 1 filtered by Eleven left out.*",
        '',
        '### @hnshah (Hiten Shah ✓)',
        `*[${when}](https://x.com/hnshah/status/201)*`,
        '',
        'How did you land on pricing?',
        '',
        '❤️ 12',
        '',
        '> ↳ **@TomasMann1878** (Tomas Mann ✓) replying to @hnshah',
        `> *[${when}](https://x.com/TomasMann1878/status/202)*`,
        '>',
        '> Ran three tiers for a month and kept the one people picked.',
        '>',
        '> > **@carol** (Carol)',
        `> > *[${when}](https://x.com/carol/status/300)*`,
        '> >',
        '> > Pricing note',
        '>',
        '> ❤️ 40',
        '',
        '> ↳ **@hnshah** (Hiten Shah ✓) replying to @TomasMann1878',
        `> *[${when}](https://x.com/hnshah/status/203)*`,
        '>',
        '> Makes sense.',
        '',
        '---',
        '',
        '### @imkhang (Khang)',
        `*[${when}](https://x.com/imkhang/status/204)*`,
        '',
        'Great breakdown.',
        '',
      ].join('\n'),
    );
  });

  it('handles note-line singular/plural, thousands separators, and unknown replying-to handles', () => {
    const r = postFrom(tweet('201', imkhang, { full_text: 'One' }))!;
    const a = postFrom(tweet('202', hnshah, { full_text: 'Two' }))!;

    // Single reply, no total, no filtered, unknown replyTo omitted.
    expect(formatReplies([{ reply: r, answers: [{ post: a }] }])).toBe(
      [
        '## Replies',
        '',
        "*1 reply, in X's order.*",
        '',
        '### @imkhang (Khang)',
        `*[${when}](https://x.com/imkhang/status/201)*`,
        '',
        'One',
        '',
        '> ↳ **@hnshah** (Hiten Shah ✓)',
        `> *[${when}](https://x.com/hnshah/status/202)*`,
        '>',
        '> Two',
      ].join('\n'),
    );

    // Total equal to N omits "of M"; total greater than N uses thousands separators without K/M.
    expect(formatReplies([{ reply: r, answers: [] }], { total: 1 })).toContain(
      "*1 reply, in X's order.*",
    );
    expect(formatReplies([{ reply: r, answers: [] }], { total: 1234, filtered: 5 })).toContain(
      "*1 of 1,234 replies, in X's order. 5 filtered by Eleven left out.*",
    );
    expect(formatReplies([{ reply: r, answers: [] }], { filtered: 1 })).toContain(
      "*1 reply, in X's order. 1 filtered by Eleven left out.*",
    );
  });

  it('drops the whole module when its top-level reply is skipped, even if an answer is not skipped', () => {
    const root = tweet('100', author, { full_text: 'Main', reply_count: 5 });
    const rFiltered = tweet('201', user('99'), {
      full_text: 'Slop',
      in_reply_to_status_id_str: '100',
    });
    const viewerAnswer = tweet('202', hnshah, {
      full_text: 'My answer to slop',
      in_reply_to_status_id_str: '201',
    });
    const rKept = tweet('203', imkhang, {
      full_text: 'Real reply',
      in_reply_to_status_id_str: '100',
    });
    const posts = new PostStore();
    posts.add(
      extractPosts(
        detail([
          focalEntry(root),
          mod('1', [item(rFiltered), item(viewerAnswer)]),
          mod('2', [item(rKept)]),
        ]),
      ),
    );
    const built = posts.answer('100', '100', true, { replies: true, skip: ['201'] });
    expect(built?.replyCount).toBe(1);
    expect(built?.markdown).toBe(
      [
        '## @TomasMann1878 (Tomas Mann ✓)',
        `*Posted: [${when}](https://x.com/TomasMann1878/status/100)*`,
        '',
        'Main',
        '',
        '💬 5',
        '',
        '---',
        '',
        '## Replies',
        '',
        "*1 of 5 replies, in X's order. 1 filtered by Eleven left out.*",
        '',
        '### @imkhang (Khang)',
        `*[${when}](https://x.com/imkhang/status/203)*`,
        '',
        'Real reply',
        '',
      ].join('\n'),
    );
  });

  it('formats a thread with replies without adding a cutAfter partial note from content.items', () => {
    const t1 = tweet('100', author, { full_text: 'Part 1', reply_count: 10 });
    const t2 = tweet('101', author, {
      full_text: 'Part 2',
      in_reply_to_status_id_str: '100',
      in_reply_to_user_id_str: '10',
    });
    const r1 = tweet('201', imkhang, {
      full_text: 'Loved this thread.',
      in_reply_to_status_id_str: '100',
    });
    const posts = new PostStore();
    posts.add(
      extractPosts(
        detail([
          focalEntry(t1),
          mod('thread', [
            item(t2),
            { item: { itemContent: { cursorType: 'ShowMore', value: 'c' } } },
          ]),
          mod('reply1', [item(r1)]),
        ]),
      ),
    );
    // Plain thread output matches master: no partial note from content.items.
    const plain = posts.answer('100', '100', true);
    expect(plain?.partial).toBeUndefined();
    expect(plain?.markdown).toBe(
      [
        '## @TomasMann1878 (Tomas Mann ✓)',
        `*Posted: [${when}](https://x.com/TomasMann1878/status/100)*`,
        '',
        'Part 1',
        '',
        '💬 10',
        '',
        '---',
        '',
        '## @TomasMann1878 (Tomas Mann ✓)',
        `*Posted: [${when}](https://x.com/TomasMann1878/status/101)*`,
        '',
        'Part 2',
        '',
      ].join('\n'),
    );

    const built = posts.answer('100', '100', true, { replies: true });
    expect(built?.kind).toBe('thread');
    expect(built?.replyCount).toBe(1);
    expect(built?.partial).toBeUndefined();
    expect(built?.fileName).toMatch(/^X thread by @TomasMann1878 2026-09-2\d with replies\.md$/);
    expect(built?.markdown).toBe(
      [
        '## @TomasMann1878 (Tomas Mann ✓)',
        `*Posted: [${when}](https://x.com/TomasMann1878/status/100)*`,
        '',
        'Part 1',
        '',
        '💬 10',
        '',
        '---',
        '',
        '## @TomasMann1878 (Tomas Mann ✓)',
        `*Posted: [${when}](https://x.com/TomasMann1878/status/101)*`,
        '',
        'Part 2',
        '',
        '---',
        '',
        '## Replies',
        '',
        "*1 of 10 replies, in X's order.*",
        '',
        '### @imkhang (Khang)',
        `*[${when}](https://x.com/imkhang/status/201)*`,
        '',
        'Loved this thread.',
        '',
      ].join('\n'),
    );
  });

  it('keeps an existing partial thread note in place when exporting a thread with replies', () => {
    const t2 = tweet('101', author, {
      full_text: 'Part 2',
      in_reply_to_status_id_str: '100',
      in_reply_to_user_id_str: '10',
      reply_count: 4,
    });
    const t3 = tweet('102', author, {
      full_text: 'Part 3',
      in_reply_to_status_id_str: '101',
      in_reply_to_user_id_str: '10',
    });
    const r1 = tweet('201', imkhang, {
      full_text: 'Reply to part 2.',
      in_reply_to_status_id_str: '101',
    });
    const posts = new PostStore();
    posts.add(extractPosts(detail([focalEntry(t2), mod('t', [item(t3)]), mod('r', [item(r1)])])));
    const built = posts.answer('101', '101', true, { replies: true });
    expect(built?.partial).toBe(
      'X had only loaded 2 posts of this thread: the earlier ones are missing.',
    );
    expect(built?.markdown).toContain(
      '*X had only loaded 2 posts of this thread: the earlier ones are missing.*\n\n---\n\n## Replies',
    );
  });

  it('formats an article with replies and names the file with replies', () => {
    const art = tweet(
      '100',
      author,
      { full_text: 'https://t.co/art', reply_count: 2 },
      {
        article: {
          article_results: {
            result: {
              title: 'How it works',
              preview_text: 'Opening lines',
              content_state: {
                blocks: [
                  { type: 'unstyled', text: 'Full body.', inlineStyleRanges: [], entityRanges: [] },
                ],
                entityMap: [],
              },
            },
          },
        },
      },
    );
    const r1 = tweet('201', imkhang, {
      full_text: 'Nice essay.',
      in_reply_to_status_id_str: '100',
    });
    const posts = new PostStore();
    posts.add(extractPosts(detail([focalEntry(art), mod('r1', [item(r1)])])));

    const built = posts.answer('100', '100', true, { replies: true });
    expect(built?.kind).toBe('article');
    expect(built?.replyCount).toBe(1);
    expect(built?.fileName).toBe('How it works with replies.md');
    expect(built?.markdown).toBe(
      [
        '# How it works',
        '',
        '## @TomasMann1878 (Tomas Mann ✓)',
        `*Published: [${when}](https://x.com/TomasMann1878/status/100)*`,
        '',
        '---',
        '',
        'Full body.',
        '',
        '---',
        '',
        '💬 2',
        '',
        '---',
        '',
        '## Replies',
        '',
        "*1 of 2 replies, in X's order.*",
        '',
        '### @imkhang (Khang)',
        `*[${when}](https://x.com/imkhang/status/201)*`,
        '',
        'Nice essay.',
        '',
      ].join('\n'),
    );
  });

  it('appends " with replies" before .md in fileName', () => {
    const post = postFrom(tweet('1', author))!;
    expect(fileName('post', post, true)).toMatch(
      /^X post by @TomasMann1878 2026-09-2\d with replies\.md$/,
    );
    expect(fileName('thread', post, true)).toMatch(
      /^X thread by @TomasMann1878 2026-09-2\d with replies\.md$/,
    );
  });

  it('shows the with-replies rows only on the focal post with surviving replies and recomputes on click', async () => {
    const root = tweet('8100', author, { full_text: 'Main', reply_count: 2 });
    const r1 = tweet('8201', hnshah, { full_text: 'Keep me', in_reply_to_status_id_str: '8100' });
    const r2 = tweet('8202', imkhang, {
      full_text: 'Filter me',
      in_reply_to_status_id_str: '8100',
    });
    const posts = new PostStore();
    posts.add(extractPosts(detail([focalEntry(root), mod('1', [item(r1)]), mod('2', [item(r2)])])));
    addTweets([
      { id: '8100', authorId: '10', handle: 'TomasMann1878', text: 'Main' },
      { id: '8201', authorId: '21', handle: 'hnshah', replyToId: '8100', text: 'Keep me' },
      { id: '8202', authorId: '22', handle: 'imkhang', replyToId: '8100', text: 'Filter me' },
    ]);

    const abort = new AbortController();
    receive<MarkdownAsk>(
      events.markdownAsk,
      ({ id, focal, build, replies, skip }) => {
        send(
          events.markdownAnswer,
          posts.answer(id, focal, build, replies ? { replies: true, skip } : undefined),
        );
      },
      abort.signal,
    );

    const watchCallbacks: ((el: HTMLElement) => void)[] = [];
    const cleanup = markdownFeature.run?.({
      options: {},
      signal: abort.signal,
      watch: (_selector, cb) => watchCallbacks.push(cb),
      onRoute: () => {},
      onData: () => {},
    } as FeatureContext<Record<string, never>>);

    const openShareMenu = (postId: string, handle: string) => {
      const shareBtn = h('button', {
        type: 'button',
        'aria-haspopup': 'menu',
        'aria-expanded': 'true',
      });
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      path.setAttribute('d', `${SHARE_ICON}z`);
      svg.append(path);
      shareBtn.append(svg);
      const article = h(
        'article',
        { 'data-testid': 'tweet' },
        h('a', { href: `/${handle}/status/${postId}` }, h('time')),
        shareBtn,
      );
      const template = h('div', { role: 'menuitem' });
      const tplSvg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      const tplPath = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      tplPath.setAttribute('d', 'M0 0');
      tplSvg.append(tplPath);
      template.append(tplSvg, h('span', {}, 'Copy link'));
      const dropdown = h('div', { 'data-testid': 'Dropdown' }, template);
      const menu = h('div', { role: 'menu' }, h('div', {}, dropdown));
      document.body.replaceChildren(article, menu);
      for (const cb of watchCallbacks) cb(dropdown);
      return dropdown;
    };

    const rowsIn = (dropdown: HTMLElement) =>
      [...dropdown.querySelectorAll<HTMLElement>('[data-eleven-markdown]')].map((el) => [
        el.getAttribute('data-eleven-markdown'),
        el.querySelector('span')?.textContent,
      ]);

    const copied: string[] = [];
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: vi.fn(async (text: string) => void copied.push(text)) },
    });

    try {
      document.body.style.backgroundColor = 'rgb(255, 255, 255)';
      history.replaceState(null, '', '/TomasMann1878/status/8100');

      // On the focal post with one reply filtered and one kept: 4 rows appear.
      const stopJudge = registerJudge('test', (id) => id === '8202');
      const focalMenu = openShareMenu('8100', 'TomasMann1878');
      expect(rowsIn(focalMenu)).toEqual([
        ['copy', 'Copy as Markdown'],
        ['save', 'Save as Markdown'],
        ['copy-replies', 'Copy with replies as Markdown'],
        ['save-replies', 'Save with replies as Markdown'],
      ]);

      // Restoring 8202 after the menu opened is picked up when clicking Copy with replies.
      restore('8202');
      focalMenu.querySelector<HTMLElement>('[data-eleven-markdown="copy-replies"]')?.click();
      await Promise.resolve();
      expect(copied[0]).toContain('### @hnshah (Hiten Shah ✓)');
      expect(copied[0]).toContain('### @imkhang (Khang)');
      expect(copied[0]).not.toContain('filtered by Eleven');
      expect(
        document.getElementById('eleven-toast-host')?.shadowRoot?.querySelector('[role="status"]')
          ?.textContent,
      ).toBe('Post and 2 replies copied as Markdown');
      stopJudge();

      // On a non-focal reply on the same status page: only the 2 plain rows appear.
      const replyMenu = openShareMenu('8201', 'hnshah');
      expect(rowsIn(replyMenu)).toEqual([
        ['copy', 'Copy as Markdown'],
        ['save', 'Save as Markdown'],
      ]);

      // On the focal post when every reply is filtered: only the 2 plain rows appear.
      const stopAll = registerJudge('test-all', (id) => id === '8201' || id === '8202');
      // 8202 was restored above, so test with a fresh focal post whose only reply is filtered.
      const root2 = tweet('8300', author, { full_text: 'Solo' });
      const rOnly = tweet('8301', imkhang, {
        full_text: 'Spam',
        in_reply_to_status_id_str: '8300',
      });
      posts.add(extractPosts(detail([focalEntry(root2), mod('only', [item(rOnly)])])));
      addTweets([
        { id: '8300', authorId: '10', handle: 'TomasMann1878', text: 'Solo' },
        { id: '8301', authorId: '22', handle: 'imkhang', replyToId: '8300', text: 'Spam' },
      ]);
      const stopOnly = registerJudge('test-only', (id) => id === '8301');
      history.replaceState(null, '', '/TomasMann1878/status/8300');
      const filteredMenu = openShareMenu('8300', 'TomasMann1878');
      expect(rowsIn(filteredMenu)).toEqual([
        ['copy', 'Copy as Markdown'],
        ['save', 'Save as Markdown'],
      ]);
      stopOnly();
      stopAll();

      // If replies evaluation throws when opening the menu, plain rows still appear.
      const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
      history.replaceState(null, '', '/TomasMann1878/status/8100');
      const stopBrokenOpen = registerJudge('broken-open', () => {
        throw new Error('boom on open');
      });
      const fallbackMenu = openShareMenu('8100', 'TomasMann1878');
      expect(rowsIn(fallbackMenu)).toEqual([
        ['copy', 'Copy as Markdown'],
        ['save', 'Save as Markdown'],
      ]);
      stopBrokenOpen();

      // If replies evaluation throws on click, the error toast is shown and the menu closes.
      let failClick = false;
      const stopBrokenClick = registerJudge('broken-click', () => {
        if (failClick) throw new Error('boom on click');
        return false;
      });
      const clickMenu = openShareMenu('8100', 'TomasMann1878');
      expect(rowsIn(clickMenu)).toHaveLength(4);
      failClick = true;
      clickMenu.querySelector<HTMLElement>('[data-eleven-markdown="copy-replies"]')?.click();
      await Promise.resolve();
      expect(
        document.getElementById('eleven-toast-host')?.shadowRoot?.querySelector('[role="status"]')
          ?.textContent,
      ).toBe('Couldn’t copy the Markdown');
      stopBrokenClick();
      errorSpy.mockRestore();
    } finally {
      abort.abort();
      cleanup?.();
      document.body.style.backgroundColor = '';
      document.body.replaceChildren();
    }
  });
});
