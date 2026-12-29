import { known } from './known.ts';

/**
 * Compact facts about a tweet and its author, read from X's own API responses by the page
 * script. Eleven never requests this data itself.
 *
 * X leaves facts out, more often on its new client. A fact it didn't give is missing here, never
 * `false`: not knowing something about a post is no reason to fold it.
 */
export interface TweetMeta {
  id: string;
  authorId: string;
  handle: string;
  /** Paid (or gifted) blue check. */
  blueVerified?: boolean;
  /** Gold/grey organization or government check. */
  orgVerified?: boolean;
  /** The logged-in user follows the author. */
  following?: boolean;
  /** The author follows the logged-in user. */
  followedBy?: boolean;
  /** Author account creation time (ms since epoch), when known. */
  authorCreatedAt?: number;
  /** How many accounts the author follows, and how many follow them, when known. */
  authorFollowing?: number;
  authorFollowers?: number;
  createdAt?: number;
  conversationId?: string;
  replyToId?: string;
  replyToUserId?: string;
  /** Set when this tweet is a repost wrapper; the reposted tweet's id. */
  repostOf?: string;
  quoteOf?: string;
  /** Ids of the accounts @mentioned in the text itself, not counting who it replies to. */
  mentions?: string[];
  /** The link card under the post, when it has one. */
  card?: TweetCard;
  /**
   * An ad, which Eleven leaves alone. Said by the timeline item holding the post, not the post,
   * so a copy without it doesn't make the post an ordinary one.
   */
  promoted?: true;
  /** How many times X says the post was seen. X stopped drawing it in timelines but still sends it. */
  views?: number;
  text: string;
}

/** A link card: where its link really goes, which the card's own t.co link hides. */
export interface TweetCard {
  /** The card's link as it is in the page, `https://t.co/…`. */
  tco: string;
  /** Where the author pointed it. Can itself be a publisher's short link (nyti.ms/…). */
  url: string;
  /** The site the link ends up on, as X resolved it (`www.nytimes.com`), short link or not. */
  domain?: string;
}

export interface TimelineEntry {
  time: number;
  ids: string[];
  /**
   * X's name for what put the entry in the timeline, when it says: `for_you_in_network`,
   * `for_you_simclusters`, `for_you_phoenix_retrieval`…
   */
  source?: string;
}

/** The account that reposted a post. */
export interface Reposter {
  id: string;
  handle: string;
}

const tweets = new Map<string, TweetMeta>();
/** Original tweet id → the (latest seen) account that reposted it. */
const reposters = new Map<string, Reposter>();
/** A card's t.co link → the card. */
const cards = new Map<string, TweetCard>();
/** Tweet id → ids of the loaded replies to it. */
const replies = new Map<string, Set<string>>();
/** Tweet id → when its timeline entry was posted (see extractEntries). */
const entryTimes = new Map<string, number>();
/** Tweet id → what put its entry in the timeline (TimelineEntry.source). */
const entrySources = new Map<string, string>();

export type FollowingOrder = 'recent' | 'popular';
let following: FollowingOrder | undefined;

export function setFollowingOrder(order: FollowingOrder) {
  following = order;
}

/** The order X last requested the Following timeline in; undefined until it has. */
export function followingOrder(): FollowingOrder | undefined {
  return following;
}

/**
 * What two copies of the same post say together: the newer one's facts, and the older one's where
 * the newer has none. An id's text never changes (an edited post gets a new id) but does arrive
 * cut short or not at all, so the longer one is the post's.
 */
export function mergeTweets(older: TweetMeta, newer: TweetMeta): TweetMeta {
  const merged = known({ ...older }, newer);
  if (older.text.length > newer.text.length) merged.text = older.text;
  return merged;
}

export function addTweets(batch: TweetMeta[]) {
  for (const incoming of batch) {
    const seen = tweets.get(incoming.id);
    const tweet = seen ? mergeTweets(seen, incoming) : incoming;
    tweets.set(tweet.id, tweet);
    if (tweet.card) cards.set(tweet.card.tco, tweet.card);
    if (tweet.repostOf) {
      reposters.set(tweet.repostOf, { id: tweet.authorId, handle: tweet.handle });
    }
    if (tweet.replyToId) {
      const set = replies.get(tweet.replyToId) ?? new Set();
      replies.set(tweet.replyToId, set.add(tweet.id));
    }
  }
}

export function addEntries(batch: TimelineEntry[]) {
  for (const entry of batch) {
    for (const id of entry.ids) {
      entryTimes.set(id, entry.time);
      if (entry.source) entrySources.set(id, entry.source);
    }
  }
}

export function getTweet(id: string): TweetMeta | undefined {
  return tweets.get(id);
}

/** The link card whose link in the page is `tco`. */
export function cardLink(tco: string): TweetCard | undefined {
  return cards.get(tco);
}

export function reposterOf(id: string): Reposter | undefined {
  return reposters.get(id);
}

/**
 * Whether any of `handles` (lowercase) replied to this post, directly or further down its
 * reply chain, among the replies X has loaded.
 */
export function answeredBy(id: string, handles: ReadonlySet<string>): boolean {
  const seen = new Set<string>();
  const queue = [id];
  for (let next = queue.pop(); next; next = queue.pop()) {
    for (const child of replies.get(next) ?? []) {
      if (seen.has(child)) continue;
      seen.add(child);
      const handle = tweets.get(child)?.handle.toLowerCase();
      if (handle && handles.has(handle)) return true;
      queue.push(child);
    }
  }
  return false;
}

/** All loaded replies under `id` (direct and nested, excluding `id` itself). */
export function repliesUnder(id: string): TweetMeta[] {
  const seen = new Set<string>([id]);
  const found: TweetMeta[] = [];
  const queue = [id];
  for (let next = queue.pop(); next; next = queue.pop()) {
    for (const child of replies.get(next) ?? []) {
      if (seen.has(child)) continue;
      seen.add(child);
      const tweet = tweets.get(child);
      if (tweet) found.push(tweet);
      queue.push(child);
    }
  }
  return found;
}

/** Tweet ids are snowflakes: the top bits are milliseconds since Twitter's epoch. */
export function snowflakeTime(id: string): number {
  return Number(BigInt(id) >> 22n) + 1288834974657;
}

export function entryTime(id: string): number | undefined {
  return entryTimes.get(id);
}

export function entrySource(id: string): string | undefined {
  return entrySources.get(id);
}
