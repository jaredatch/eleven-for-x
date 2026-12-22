// X's new client as far as page/store.ts reaches into it: React's component tree on the document,
// the router in it, and its Relay store, filled from a response the way Relay does. The accounts
// are invented.

type Json = Record<string, unknown>;

/** A response field and the name its record has in the store, where the two differ. */
const FIELD: Record<string, string> = { promotedMetadata: 'promoted_metadata' };

/** What a new client's response leaves out and the store has as null: X said nothing. */
const FIELDS: Record<string, string[]> = {
  TimelineTweet: ['promoted_metadata'],
  Tweet: ['note_tweet', 'card', 'quoted_tweet_results', 'reply_to_results'],
  User: ['verification', 'relationship_perspectives', 'relationship_counts', 'is_following'],
};

export class FakeStore {
  records = new Map<string, unknown>();
  reads = 0;
  scans = 0;

  /** Files a response under `path`, as Relay files one: flat, linked by id. */
  add(path: string, response: unknown): this {
    this.link(response, `client:${path}`);
    return this;
  }

  private link(value: unknown, path: string): unknown {
    if (Array.isArray(value)) {
      if (!value.some((v) => v && typeof v === 'object')) return value;
      return { __refs: value.map((v, i) => (this.link(v, `${path}:${i}`) as Json).__ref) };
    }
    if (!value || typeof value !== 'object') return value;
    const o = value as Json;
    const name = String(o.__typename);
    const global = (name === 'Tweet' || name === 'User') && o.rest_id;
    const id = global ? btoa(`${name}:${o.rest_id}`) : path;
    const record: Json = Object.fromEntries((FIELDS[name] ?? []).map((field) => [field, null]));
    for (const [key, child] of Object.entries(o)) {
      record[FIELD[key] ?? key] = this.link(child, `${id}:${key}`);
    }
    // The same object from two places is one record, with whatever either has.
    const before = this.records.get(id) as Json | undefined;
    for (const [key, had] of Object.entries(before ?? {})) record[key] ??= had;
    this.records.set(id, { __id: id, ...record });
    return { __ref: id };
  }

  source = {
    get: (id: string): unknown => {
      this.reads++;
      return this.records.get(id);
    },
    getRecordIDs: () => {
      this.scans++;
      return [...this.records.keys()];
    },
  };

  /** Any other member X's router and store have: using one would do more than read. */
  router = {
    navigate: forbidden,
    options: {
      context: {
        relayEnvironment: {
          getStore: () => ({ getSource: () => this.source, publish: forbidden, notify: forbidden }),
          execute: forbidden,
        },
      },
    },
  };
}

function forbidden() {
  throw new Error('only reading is allowed');
}

const CONTAINER = '__reactContainer$abc123';

/** React has started: its tree hangs on the document, with the router some way down. */
export function mountReact(router: unknown) {
  const provider = { memoizedProps: { value: router } };
  const hostile = {
    memoizedProps: {
      value: new Proxy(
        {},
        {
          get() {
            throw new Error('do not touch');
          },
        },
      ),
    },
    sibling: provider,
  };
  const root: Json = { memoizedProps: null, child: { memoizedProps: 'text', child: hostile } };
  root.stateNode = { current: root };
  // The document keeps the version of the root from before the first render, without children.
  (document as unknown as Json)[CONTAINER] = { stateNode: root.stateNode };
}

export function unmountReact() {
  delete (document as unknown as Json)[CONTAINER];
}

interface Facts {
  author?: string;
  replyTo?: string;
  conversation?: string;
  verified?: boolean;
  /** Fields of the post, over the usual ones. */
  more?: Json;
  /** Fields of its author, over the usual ones. */
  person?: Json;
}

/** An account as the new client's responses have it. */
export const person = (handle: string, more: Json = {}, verified = false): Json => ({
  __typename: 'User',
  // Short, like an old account's: a long one is read as a date.
  rest_id: [...handle]
    .map((c) => c.charCodeAt(0))
    .join('')
    .slice(-10),
  core: { name: 'A name', screen_name: handle },
  is_following: false,
  is_followed_by: false,
  relationship_counts: { followers: 12, following: 34 },
  relationship_perspectives: { following: false, followed_by: false },
  verification: { is_blue_verified: verified },
  ...more,
});

/** A post as the new client's responses have it. */
export const tweet = (
  id: string,
  { author = `acct${id}`, replyTo, conversation, verified, more, person: about }: Facts = {},
): Json => ({
  __typename: 'Tweet',
  rest_id: id,
  core: { user_results: { result: person(author, about, verified) } },
  details: {
    created_at_ms: 1_790_000_000_000,
    display_text_range: [0, 11],
    full_text: 'some words',
  },
  legacy: { conversation_id_str: conversation ?? id, lang: 'en' },
  mention_entities: [],
  url_entities: [],
  ...(replyTo && { reply_to_results: { __typename: 'TweetResults', rest_id: replyTo } }),
  ...more,
});

/** A timeline's item with a post in it, in its entry. */
export const entry = (post: Json, { ad }: { ad?: boolean } = {}): Json => ({
  entry_id: `tweet-${post.rest_id}`,
  content: {
    __typename: 'TimelineTimelineItem',
    itemContent: {
      __typename: 'TimelineTweet',
      tweet_results: { rest_id: post.rest_id, result: post },
      ...(ad && { promotedMetadata: { impression_id: 'abc' } }),
    },
  },
});

export const cursorEntry = (value: string, type = 'Bottom'): Json => ({
  entry_id: `cursor-${type.toLowerCase()}-1`,
  content: { __typename: 'TimelineTimelineCursor', cursor_type: type, value },
});

/** A repost of `post`, which holds it whole. */
export const repost = (id: string, author: string, post: Json): Json =>
  tweet(id, {
    author,
    more: {
      legacy: {
        conversation_id_str: id,
        retweeted_status_results: { rest_id: post.rest_id, result: post },
      },
    },
  });
