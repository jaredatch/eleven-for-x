import { describe, expect, it } from 'vitest';
import { archiveUrl, validService } from '../src/core/archives.ts';
import { snowflakeTime } from '../src/core/tweets.ts';
import { accountAge, joinedFromId, lopsidedFollows } from '../src/core/users.ts';
import { archiveTarget } from '../src/features/archive/index.ts';
import { isNewsSite } from '../src/features/archive/sites.ts';
import { articleAge, articleDate } from '../src/features/article-date/index.ts';
import { ago } from '../src/features/catch-up/index.ts';
import { cleanLink } from '../src/features/clean-links/index.ts';
import { accountLine } from '../src/features/hover-card/index.ts';
import { shortCount } from '../src/features/metrics/index.ts';
import { botRequest, fastReply } from '../src/features/reply-triage/index.ts';
import { strayReply } from '../src/features/stray-replies/index.ts';
import { formatTimestamp } from '../src/features/timestamps/index.ts';
import { whyLabel } from '../src/features/why/index.ts';

describe('snowflakeTime', () => {
  it('reads the creation time from a tweet id', () => {
    expect(new Date(snowflakeTime('2102856251558527162')).toISOString()).toBe(
      '2026-09-23T20:22:54.208Z',
    );
  });
});

describe('ago', () => {
  const now = Date.parse('2026-09-23T12:00:00Z');
  it.each([
    [now - 20_000, '1m ago'],
    [now - 45 * 60_000, '45m ago'],
    [now - 3 * 3_600_000, '3h ago'],
    [now - 50 * 3_600_000, '2d ago'],
  ])('%s → %s', (time, text) => {
    expect(ago(time, now)).toBe(text);
  });
});

describe('formatTimestamp', () => {
  const now = new Date(2026, 8, 23, 18, 0);
  it('shows only the time for today', () => {
    expect(formatTimestamp(new Date(2026, 8, 23, 16, 24), now)).not.toMatch(/Sep/);
  });
  it('adds the date this year and the year before that', () => {
    expect(formatTimestamp(new Date(2026, 0, 5, 9, 0), now)).toMatch(/Jan/);
    expect(formatTimestamp(new Date(2024, 0, 5, 9, 0), now)).toMatch(/2024/);
  });
});

describe('articleAge', () => {
  const now = Date.UTC(2026, 11, 7, 12);
  const HOUR = 3_600_000;
  it.each([
    [20_000, '1 minute ago'],
    [45 * 60_000, '45 minutes ago'],
    [5 * HOUR, '5 hours ago'],
    [30 * HOUR, '1 day ago'],
    [5 * 24 * HOUR, '5 days ago'],
    [35 * 24 * HOUR, '5 weeks ago'],
    [150 * 24 * HOUR, '5 months ago'],
    [800 * 24 * HOUR, '2 years ago'],
  ])('%s ms → %s', (passed, text) => {
    expect(articleAge(now - passed, now)).toBe(text);
  });
  it('follows the date with the age', () => {
    expect(articleDate(now - 4 * 24 * HOUR, now)).toMatch(/2026.* · 4 days ago$/);
  });
});

describe('joinedFromId', () => {
  const now = Date.parse('2026-12-22T00:00:00Z');
  it.each([
    ['a 19-digit id', '2102856251558527162', '2026-09-23'],
    ['an 18-digit id', '800000000000000000', '2016-11-19'],
    ['a short id: an old account', '1234567890', undefined],
    ['a date before such ids existed', '100000000000000000', undefined],
    ['a date still to come', '9000000000000000000', undefined],
    ['anything else', 'abc', undefined],
  ])('%s', (_, id, day) => {
    const joined = joinedFromId(id, now);
    expect(joined && new Date(joined).toISOString().slice(0, 10)).toBe(day);
  });
});

describe('accountAge', () => {
  const now = Date.UTC(2026, 10, 8);
  const daysAgo = (n: number) => now - n * 24 * 60 * 60 * 1000;
  it.each([
    [0, '0 days old'],
    [1, '1 day old'],
    [13, '13 days old'],
    [14, '2 weeks old'],
    [59, '8 weeks old'],
    [60, '2 months old'],
    [364, '12 months old'],
    [365, '1 year old'],
    [800, '2 years old'],
  ])('%i days → %s', (days, label) => {
    expect(accountAge(daysAgo(days), now)).toBe(label);
  });
});

describe('fastReply', () => {
  const parent = Date.parse('2026-11-10T12:00:00Z');
  // The inverse of snowflakeTime: an id minted at this time.
  const idAt = (ms: number) => String(BigInt(ms - 1288834974657) << 22n);
  const reply = (seconds: number, text: string) =>
    fastReply({ id: idAt(parent + seconds * 1000), replyToId: idAt(parent), text });
  const sentences = 'This is such an important point. I have been saying it for years. More soon.';

  it.each([
    ['a quip in 8s passes', 8, 'lol no way', undefined],
    ['three sentences in 8s do not', 8, sentences, 8],
    ['three sentences in 30s pass', 30, sentences, undefined],
    ['a quip in 2s does not', 2.6, 'first', 2],
    ['mentions and links are not typed', 4, '@someone @other https://t.co/abcdefghij', undefined],
    ['a long reply after a minute passes', 61, sentences.repeat(20), undefined],
  ])('%s', (_name, seconds, text, expected) => {
    expect(reply(seconds, text)).toBe(expected);
  });

  it('ignores posts that are not replies', () => {
    expect(fastReply({ id: idAt(parent), text: sentences })).toBeUndefined();
  });
});

describe('lopsidedFollows', () => {
  it.each([
    [4200, 31, true],
    [40, 3, false], // New real user: under the floor.
    [1500, 900, false],
    [1001, 100, true],
    [5000, 0, true],
    [5000, undefined, false], // Nothing to compare with.
    [undefined, 3, false],
    [undefined, undefined, false],
  ])('following %s, %s followers → %s', (following, followers, expected) => {
    expect(lopsidedFollows(following, followers)).toBe(expected);
  });
});

describe('botRequest', () => {
  const bot = '2085838061347217408';
  it.each([
    ['a reply naming @bot is a request', { authorId: '1', mentions: ['5', bot] }, 'request'],
    ['@bot replying to someone is its answer', { authorId: bot, replyToUserId: '1' }, 'answer'],
    ['@bot continuing its own thread is not', { authorId: bot, replyToUserId: bot }, undefined],
    ['nor is a post by @bot', { authorId: bot }, undefined],
    ['naming someone else is neither', { authorId: '1', mentions: ['5'] }, undefined],
    ['nor is naming no one', { authorId: '1' }, undefined],
  ])('%s', (_name, reply, expected) => {
    expect(botRequest(reply)).toBe(expected);
  });
});

describe('cleanLink', () => {
  it.each([
    // As X's "Copy link" wrote it, 2026-11-11.
    ['https://x.com/someone/status/2120616931300675679?a=1Nl_q5e6_P5xTq3xFp0&s=20', true],
    ['https://twitter.com/someone/status/2120616931300675679?s=20&t=abc', true],
    ['https://x.com/someone/status/2120616931300675679/photo/1?s=20', true],
    ['https://x.com/someone/status/2120616931300675679', false], // Already clean.
    ['https://x.com/search?q=cats', false],
    ['look: https://x.com/someone/status/2120616931300675679?s=20', false],
    ['https://example.com/someone/status/1?s=20', false],
  ])('%s', (link, cleaned) => {
    expect(cleanLink(link)).toBe(cleaned ? link.slice(0, link.indexOf('?')) : undefined);
  });
});

describe('accountLine', () => {
  const now = Date.UTC(2026, 10, 11);
  const created = Date.UTC(2019, 2, 15);

  it('says when the account joined and how old that makes it', () => {
    const line = accountLine({ createdAt: created, following: 834, followers: 8983 }, now);
    expect(line).toMatch(/^Joined .*2019.* · 7 years old$/);
  });

  it('adds the follow ratio only when it stands out', () => {
    expect(accountLine({ createdAt: created, following: 4200, followers: 31 }, now)).toMatch(
      / · 7 years old · follows 135× more than follow back$/,
    );
    expect(accountLine({ following: 5000, followers: 0 }, now)).toBe('follows 5,000, no followers');
  });

  it('has nothing to say about an account X told us nothing about', () => {
    expect(accountLine({}, now)).toBeUndefined();
    expect(accountLine({ following: 5000 }, now)).toBeUndefined();
  });
});

describe('shortCount', () => {
  // The pairs X itself drew, seen live 2026-12-29: it cuts a count short, never rounds it up.
  it.each([
    [5, '5'],
    [949, '949'],
    [1037, '1K'],
    [1261, '1.2K'],
    [1829, '1.8K'],
    [58154, '58.1K'],
    [1_250_000, '1.2M'],
  ])('%s → %s', (n, text) => {
    expect(shortCount(n)).toBe(text);
  });
});

describe('whyLabel', () => {
  it.each([
    ['for_you_in_network', undefined],
    ['for_you_simclusters', 'Suggested · popular in your interests'],
    ['for_you_phoenix_retrieval', 'Suggested · based on what you engage with'],
    ['for_you_phoenix_retrieval_cold', 'Suggested · based on what you engage with'],
    ['for_you_something_new', 'Suggested'], // A recommender this version has not seen.
    ['following_in_network', undefined],
    [undefined, undefined],
  ])('%s → %s', (source, label) => {
    expect(whyLabel(source)).toBe(label);
  });
});

describe('archiveTarget', () => {
  const card = (url: string, domain?: string) => ({ tco: 'https://t.co/abc', url, domain });

  it('offers news sites only, unless set to all links', () => {
    expect(archiveTarget(card('https://www.nytimes.com/2026/11/11/a.html'), 'news')).toBe(
      'https://www.nytimes.com/2026/11/11/a.html',
    );
    expect(archiveTarget(card('https://example.com/post'), 'news')).toBeUndefined();
    expect(archiveTarget(card('https://example.com/post'), 'all')).toBe('https://example.com/post');
  });

  it('goes by the site a short link ends up on', () => {
    expect(archiveTarget(card('https://nyti.ms/3UTZXLJ', 'www.nytimes.com'), 'news')).toBe(
      'https://nyti.ms/3UTZXLJ',
    );
  });

  it('drops what only tracks the click', () => {
    expect(
      archiveTarget(card('https://www.wsj.com/tech/a-1?mod=hp_lead&st=x#comments'), 'news'),
    ).toBe('https://www.wsj.com/tech/a-1');
    // Elsewhere the query can be the page itself.
    expect(
      archiveTarget(card('https://www.youtube.com/watch?v=abc&utm_source=x&fbclid=1'), 'all'),
    ).toBe('https://www.youtube.com/watch?v=abc');
  });

  it('skips posts on X and anything that is not a web link', () => {
    expect(archiveTarget(card('https://x.com/i/article/1'), 'all')).toBeUndefined();
    expect(archiveTarget(card('not a link'), 'all')).toBeUndefined();
  });
});

describe('isNewsSite', () => {
  it.each([
    ['nytimes.com', true],
    ['www.nytimes.com', true],
    ['cooking.nytimes.com', true],
    ['asia.nikkei.com', true],
    ['notnytimes.com', false],
    ['nytimes.com.example.org', false],
  ])('%s → %s', (host, expected) => {
    expect(isNewsSite(host)).toBe(expected);
  });
});

describe('archive services', () => {
  it('fills the link into a service address', () => {
    const link = 'https://www.nytimes.com/a.html';
    expect(archiveUrl({ name: 'A', url: 'https://archive.ph/newest/{url}' }, link)).toBe(
      'https://archive.ph/newest/https://www.nytimes.com/a.html',
    );
    expect(archiveUrl({ name: 'B', url: 'https://example.com/?u={url_encoded}' }, link)).toBe(
      'https://example.com/?u=https%3A%2F%2Fwww.nytimes.com%2Fa.html',
    );
  });

  it('accepts a named https address with a token after its host', () => {
    expect(validService(' Mine ', ' https://example.com/{url} ')).toEqual({
      name: 'Mine',
      url: 'https://example.com/{url}',
    });
    expect(validService('', 'https://example.com/{url}')).toBeUndefined();
    expect(validService('Mine', 'http://example.com/{url}')).toBeUndefined();
    expect(validService('Mine', 'https://example.com/read')).toBeUndefined();
    // The link can't choose where the click goes.
    expect(validService('Mine', 'https://{url}/read')).toBeUndefined();
    expect(validService('Mine', 'https://{url}')).toBeUndefined();
  });
});

describe('strayReply', () => {
  const post = (id: string, handle: string, replyToId?: string, following = false) => ({
    id,
    authorId: `id-${handle}`,
    handle,
    following,
    replyToId,
  });
  const among = (...posts: Parameters<typeof strayReply>[0][]) => {
    const byId = new Map(posts.map((p) => [p.id, p]));
    return (id: string) => byId.get(id);
  };
  const reply = post('3', 'friend', '2', true);

  it('is a reply to someone you don’t follow, with the posts above it', () => {
    const lookup = among(post('1', 'stranger'), post('2', 'other', '1'));
    expect(strayReply(reply, lookup, 'me')).toEqual({ to: 'other', above: ['2', '1'] });
  });

  it('takes the replier’s earlier replies with it', () => {
    const lookup = among(post('1', 'stranger'), post('2', 'friend', '1', true));
    expect(strayReply(reply, lookup, 'me')).toEqual({ to: 'stranger', above: ['2', '1'] });
    const back = post('4', 'friend', '3', true);
    const longer = among(
      post('1', 'stranger'),
      post('2', 'friend', '1', true),
      post('3', 'other', '2'),
    );
    expect(strayReply(back, longer, 'me')).toEqual({ to: 'other', above: ['3', '2', '1'] });
  });

  it.each([
    ['a post that isn’t a reply', post('3', 'friend'), among()],
    ['the replier’s own thread', reply, among(post('1', 'friend'), post('2', 'friend', '1', true))],
    [
      'a second reply when X didn’t send who the first answered',
      reply,
      among(post('2', 'friend', '0', true)),
    ],
    ['a reply whose parent X didn’t send', reply, among()],
    [
      'a conversation with someone you may follow',
      reply,
      among({ ...post('1', 'maybe'), following: undefined }, post('2', 'other', '1')),
    ],
    ['a reply to someone you follow', reply, among(post('2', 'pal', undefined, true))],
    ['a reply to you', reply, among(post('2', 'Me'))],
    ['your own reply', post('3', 'Me', '2'), among(post('2', 'stranger'))],
    ['a thread the replier started', reply, among(post('1', 'friend'), post('2', 'other', '1'))],
    [
      'a conversation someone you follow started',
      reply,
      among(post('1', 'pal', undefined, true), post('2', 'other', '1')),
    ],
  ])('leaves %s alone', (_, candidate, lookup) => {
    expect(strayReply(candidate, lookup, 'me')).toBeUndefined();
  });
});
