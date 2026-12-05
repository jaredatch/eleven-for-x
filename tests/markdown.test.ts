import { describe, expect, it } from 'vitest';
import { fileName, formatDate, formatNumber } from '../src/core/markdown.ts';
import { articleBody, extractPosts, PostStore, postFrom } from '../src/page/posts.ts';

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
