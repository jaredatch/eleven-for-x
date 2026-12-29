import { known } from '../core/known.ts';
import {
  mergeTweets,
  snowflakeTime,
  type TimelineEntry,
  type TweetCard,
  type TweetMeta,
} from '../core/tweets.ts';
import { joinedFromId, type UserMeta } from '../core/users.ts';

// X's GraphQL shapes drift, and its old and new web clients each have their own, so everything
// here is read defensively and fields are looked up in every place they are known to be. The new
// client writes names in snake_case and splits a post's `legacy` into `details`, `*_entities` and
// `reply_to_*`; what the two have in common is read once.

type Json = Record<string, unknown>;

export const obj = (v: unknown): Json | undefined =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Json) : undefined;
export const str = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined);
const bool = (v: unknown): boolean | undefined => (typeof v === 'boolean' ? v : undefined);
const num = (v: unknown): number | undefined => (typeof v === 'number' ? v : undefined);
const time = (v: unknown): number | undefined => {
  const ms = typeof v === 'string' ? Date.parse(v) : Number.NaN;
  return Number.isNaN(ms) ? undefined : ms;
};

/** Tweets hidden behind visibility wrappers keep the real tweet one level down. */
export function unwrap(result: unknown): Json | undefined {
  const o = obj(result);
  if (o?.__typename === 'TweetWithVisibilityResults') return obj(o.tweet);
  return o;
}

/** The id of the post or account in a `{ result }` holder. The new client's holders name it too. */
export function heldId(holder: unknown): string | undefined {
  const o = obj(holder);
  return str(unwrap(o?.result)?.rest_id) ?? str(o?.rest_id);
}

/**
 * Accounts the author @mentioned in the text. A reply's text starts with the handles of everyone
 * it replies to, which X adds itself; display_text_range starts after them. Without it the two
 * can't be told apart.
 */
function mentionsIn(tweet: Json, legacy: Json): string[] | undefined {
  const mentions = obj(legacy.entities)?.user_mentions ?? tweet.mention_entities;
  const range = obj(tweet.details)?.display_text_range ?? legacy.display_text_range;
  const start = Array.isArray(range) ? num(range[0]) : undefined;
  if (!Array.isArray(mentions) || start === undefined) return undefined;
  const ids = new Set<string>();
  for (const mention of mentions) {
    const { id_str, indices } = obj(mention) ?? {};
    const at = Array.isArray(indices) ? num(indices[0]) : undefined;
    if (typeof id_str === 'string' && (at ?? start) >= start) ids.add(id_str);
  }
  return ids.size ? [...ids] : undefined;
}

/**
 * The post's link card (X's `summary` and `summary_large_image` cards). The card only carries
 * its t.co link; the post's own link entities say where that goes.
 */
function cardFrom(tweet: Json, legacy: Json): TweetCard | undefined {
  const card = obj(obj(tweet.card)?.legacy);
  const tco = str(card?.url);
  if (!card || !tco || !str(card.name)?.startsWith('summary')) return undefined;

  const note = obj(obj(obj(tweet.note_tweet)?.note_tweet_results)?.result);
  const links = [
    obj(legacy.entities)?.urls,
    tweet.url_entities,
    obj(note?.entity_set)?.urls,
  ].flatMap((urls) => (Array.isArray(urls) ? urls : []));
  const url = str(links.map(obj).find((link) => link?.url === tco)?.expanded_url);
  if (!url) return undefined;

  const values = Array.isArray(card.binding_values) ? card.binding_values.map(obj) : [];
  const domain = str(obj(values.find((v) => v?.key === 'domain')?.value)?.string_value);
  return known<TweetCard>({ tco, url }, { domain });
}

function userFrom(user: Json): UserMeta {
  const core = obj(user.core);
  const legacy = obj(user.legacy);
  const counts = obj(user.relationship_counts);
  const id = str(user.rest_id) ?? '';
  return known<UserMeta>(
    {
      id,
      handle: str(core?.screen_name) ?? str(legacy?.screen_name) ?? '',
    },
    {
      // The new client leaves the date out for nearly everyone.
      createdAt:
        num(core?.created_at_ms) ??
        time(core?.created_at ?? legacy?.created_at) ??
        joinedFromId(id),
      following: num(counts?.following ?? legacy?.friends_count),
      followers: num(counts?.followers ?? legacy?.followers_count),
      followedBy: bool(
        obj(user.relationship_perspectives)?.followed_by ??
          legacy?.followed_by ??
          user.is_followed_by,
      ),
      // An account with nothing there sends an empty string.
      location: (str(obj(user.location)?.location) ?? str(legacy?.location))?.trim() || undefined,
    },
  );
}

/** X sends the view count as digits in a string, and nothing for a post with none counted. */
function viewsOf(tweet: Json): number | undefined {
  const count = obj(tweet.views)?.count;
  const views = typeof count === 'string' && /^\d+$/.test(count) ? Number(count) : num(count);
  return views !== undefined && Number.isSafeInteger(views) ? views : undefined;
}

/**
 * The author's checks. An ordinary account has no `verified_type`, so its absence means "no
 * organization check" as long as X said anything about verification, and nothing otherwise.
 */
function checksOf(user: Json): Pick<TweetMeta, 'blueVerified' | 'orgVerified'> {
  const verification = obj(user.verification);
  const legacy = obj(user.legacy);
  const type = str(verification?.verified_type) ?? str(legacy?.verified_type);
  const blueVerified = bool(user.is_blue_verified ?? verification?.is_blue_verified);
  const verified = bool(verification?.verified ?? legacy?.verified);
  const said = type !== undefined || blueVerified !== undefined || verified !== undefined;
  return {
    blueVerified,
    orgVerified: said ? type === 'Business' || type === 'Government' : undefined,
  };
}

/**
 * X also sends posts in part: a quote inside a quote can be no more than an id and an author.
 * Those two are the least that is of use; whatever else is missing stays unset.
 */
function tweetFrom(tweet: Json): TweetMeta | undefined {
  const id = str(tweet.rest_id);
  const legacy = obj(tweet.legacy) ?? {};
  const details = obj(tweet.details);
  const user = obj(obj(obj(tweet.core)?.user_results)?.result);
  if (!id || !user) return undefined;
  const author = userFrom(user);
  if (!author.id || !author.handle) return undefined;

  return known<TweetMeta>(
    {
      id,
      authorId: author.id,
      handle: author.handle,
      // Long posts keep their full text in note_tweet; full_text is truncated.
      text:
        str(obj(obj(obj(tweet.note_tweet)?.note_tweet_results)?.result)?.text) ??
        str(details?.full_text) ??
        str(legacy.full_text) ??
        '',
    },
    {
      ...checksOf(user),
      following: bool(
        obj(user.relationship_perspectives)?.following ??
          obj(user.legacy)?.following ??
          user.is_following,
      ),
      followedBy: author.followedBy,
      authorCreatedAt: author.createdAt,
      authorFollowing: author.following,
      authorFollowers: author.followers,
      createdAt: num(details?.created_at_ms) ?? time(legacy.created_at),
      conversationId: str(legacy.conversation_id_str),
      replyToId: heldId(tweet.reply_to_results) ?? str(legacy.in_reply_to_status_id_str),
      replyToUserId: heldId(tweet.reply_to_user_results) ?? str(legacy.in_reply_to_user_id_str),
      repostOf: heldId(legacy.retweeted_status_result ?? legacy.retweeted_status_results),
      quoteOf:
        heldId(tweet.quoted_status_result ?? tweet.quoted_tweet_results) ??
        str(legacy.quoted_status_id_str),
      mentions: mentionsIn(tweet, legacy),
      card: cardFrom(tweet, legacy),
      views: viewsOf(tweet),
    },
  );
}

/** Visits every object anywhere in a GraphQL response. */
export function walk(response: unknown, visit: (o: Json) => void) {
  const stack: unknown[] = [response];
  while (stack.length) {
    const value = stack.pop();
    if (Array.isArray(value)) {
      stack.push(...value);
      continue;
    }
    const o = obj(value);
    if (!o) continue;
    visit(o);
    for (const child of Object.values(o)) if (child && typeof child === 'object') stack.push(child);
  }
}

/**
 * The id of the post `o` holds as an ad. A promoted post looks like any other: only the timeline
 * item around it says so, with `promotedMetadata` beside the post or in the entry's own id
 * (`promoted-tweet-…`, `conversationthread-…-promoted-tweet-…`).
 */
function adIn(o: Json): string | undefined {
  const promoted = str(o.entryId ?? o.entry_id)?.includes('promoted-tweet');
  const item = promoted ? obj((obj(o.content) ?? obj(o.item))?.itemContent) : o;
  if (!promoted && !obj(o.promotedMetadata)) return undefined;
  return heldId(item?.tweet_results);
}

/** Finds every tweet anywhere in a GraphQL response, including reposted and quoted ones. */
export function extractTweets(response: unknown): TweetMeta[] {
  const found = new Map<string, TweetMeta>();
  const ads = new Set<string>();
  walk(response, (o) => {
    const ad = adIn(o);
    if (ad) ads.add(ad);
    if (o.__typename !== 'Tweet') return;
    const meta = tweetFrom(o);
    if (!meta) return;
    // The same post can appear in full and in part: keep whatever either one says.
    const seen = found.get(meta.id);
    found.set(meta.id, seen ? mergeTweets(meta, seen) : meta);
  });
  for (const id of ads) {
    const ad = found.get(id);
    // A promoted repost shows the original, so that is the ad in the page. A quote inside an ad
    // is someone else's post.
    for (const shown of [ad, found.get(ad?.repostOf ?? '')]) if (shown) shown.promoted = true;
  }
  return [...found.values()];
}

/**
 * Finds every account anywhere in a GraphQL response: post authors, the profile being viewed,
 * people in lists, and the account X looks up when a hover card opens on someone not yet loaded.
 */
export function extractUsers(response: unknown): UserMeta[] {
  const found = new Map<string, UserMeta>();
  walk(response, (o) => {
    if (o.__typename !== 'User') return;
    const meta = userFrom(o);
    // The same account can appear in fuller and thinner shapes: keep whatever is known.
    if (meta.id && meta.handle)
      found.set(meta.id, known({ ...found.get(meta.id) } as UserMeta, meta));
  });
  return [...found.values()];
}

/** GraphQL operation name from a URL like /i/api/graphql/<queryId>/<Operation>?variables=… */
export function operationOf(url: string): string | undefined {
  return url.match(/\/graphql\/[^/]+\/([A-Za-z]+)/)?.[1];
}

/**
 * Timeline entries carry their position in their id: `tweet-<id>` for a post or repost,
 * `home-conversation-<newest id>` for a thread. That keeps a thread's older parent with its
 * new reply, and places a repost by when it was reposted. For you entries also name the
 * recommender that picked them (`clientEventInfo.component`). The new client writes both names
 * in snake_case.
 */
export function extractEntries(response: unknown): TimelineEntry[] {
  const entries: TimelineEntry[] = [];
  const stack: unknown[] = [response];
  while (stack.length) {
    const value = stack.pop();
    if (Array.isArray(value)) {
      stack.push(...value);
      continue;
    }
    const o = obj(value);
    if (!o) continue;
    const match = str(o.entryId ?? o.entry_id)?.match(/^(?:tweet|[a-z-]*conversation)-(\d+)$/);
    if (match?.[1] && o.content) {
      const ids = extractTweets(o.content).flatMap((t) =>
        t.repostOf ? [t.id, t.repostOf] : [t.id],
      );
      const content = obj(o.content);
      const source = str(obj(content?.clientEventInfo ?? content?.client_event_info)?.component);
      if (ids.length)
        entries.push(known<TimelineEntry>({ time: snowflakeTime(match[1]), ids }, { source }));
      continue;
    }
    for (const child of Object.values(o)) if (child && typeof child === 'object') stack.push(child);
  }
  return entries;
}
