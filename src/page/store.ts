// Posts X put in the page without a request. When a page of X's new client is opened directly, its
// server can send the first posts along with the HTML, so there is no response to read. X's own
// code keeps whatever it has loaded, however it came, in a Relay store; this looks posts up there.
//
// Read only: nothing here writes to the store or has X load anything. All of it is internal to X
// and can change any day, so whatever isn't as expected means "nothing known", which leaves a post
// as X shows it.
//
// The store is flat. A record is one object of a response, a link to another is `{ __ref: id }`
// and a list of them `{ __refs: [id, …] }`; names are the response's, and null stands for whatever
// X didn't say. So a post is put back together the way a response has it and read by extract.ts,
// which makes the facts the same either way.
//
// Posts are looked up by the timeline items holding them, never on their own: only the item says
// whether a post is an ad.

import { debug } from '../core/log.ts';
import type { TweetMeta } from '../core/tweets.ts';
import type { UserMeta } from '../core/users.ts';
import { extractTweets, extractUsers, heldId, obj, str, unwrap } from './extract.ts';

/** The two things used of Relay's record source. */
interface Source {
  get(id: string): unknown;
  getRecordIDs(): string[];
}

/** X's router, as far as it leads to the store. */
interface Router {
  options: { context: { relayEnvironment: { getStore(): { getSource(): Source } } } };
}

/** The fields to put back together: `true` for a plain value, a shape for what is linked. */
interface Shape {
  readonly [field: string]: Shape | true;
}

// What extract.ts reads of the new client's posts, and no more. Written out like this it can't go
// round in circles, as the store's links can (a post, its author, their pinned post…).
const link: Shape = { url: true, expanded_url: true };
const mention: Shape = { id_str: true, indices: true };
const idOnly: Shape = {
  rest_id: true,
  result: { __typename: true, rest_id: true, tweet: { rest_id: true } },
};
const user: Shape = {
  __typename: true,
  rest_id: true,
  is_blue_verified: true,
  is_following: true,
  is_followed_by: true,
  core: { screen_name: true, created_at_ms: true, created_at: true },
  relationship_counts: { following: true, followers: true },
  location: { location: true },
  relationship_perspectives: { following: true, followed_by: true },
  verification: { is_blue_verified: true, verified_type: true, verified: true },
};
const legacy: Shape = {
  conversation_id_str: true,
  entities: { urls: link, user_mentions: mention },
};
const post: Shape = {
  __typename: true,
  rest_id: true,
  core: { user_results: { result: user } },
  details: { created_at_ms: true, display_text_range: true, full_text: true },
  views: { count: true },
  legacy,
  mention_entities: mention,
  url_entities: link,
  note_tweet: { note_tweet_results: { result: { text: true, entity_set: { urls: link } } } },
  card: {
    legacy: {
      name: true,
      url: true,
      binding_values: { key: true, value: { string_value: true } },
    },
  },
  reply_to_results: idOnly,
  reply_to_user_results: idOnly,
  // Only its id: whether the quoted post is an ad elsewhere isn't known here.
  quoted_tweet_results: idOnly,
};
/** `of`, or the same behind a visibility wrapper (`unwrap` in extract.ts). */
const holding = (of: Shape): Shape => ({ rest_id: true, result: { ...of, tweet: of } });
const item: Shape = {
  __typename: true,
  tweet_results: holding({
    ...post,
    legacy: { ...legacy, retweeted_status_results: holding(post) },
  }),
};
/** Just enough of an item to say which posts it shows. */
const itemIds: Shape = {
  tweet_results: holding({
    __typename: true,
    rest_id: true,
    legacy: { conversation_id_str: true, retweeted_status_results: idOnly },
  }),
};

/** A plain value or a list of them. Null, an object or anything else is nothing known. */
function plain(value: unknown): unknown {
  const simple = (v: unknown) => v !== null && ['string', 'number', 'boolean'].includes(typeof v);
  if (Array.isArray(value)) return value.filter(simple);
  return simple(value) ? value : undefined;
}

/** What `value` (a link, a list of links, or an object kept in place) holds of `shape`. */
function pick(source: Source, value: unknown, shape: Shape): unknown {
  const refs = obj(value)?.__refs;
  const list = Array.isArray(refs) ? refs.map((id) => ({ __ref: id })) : value;
  if (Array.isArray(list)) {
    return list.map((one) => pickOne(source, one, shape)).filter((one) => one !== undefined);
  }
  return pickOne(source, value, shape);
}

function pickOne(source: Source, value: unknown, shape: Shape) {
  const ref = obj(value)?.__ref;
  const record = ref === undefined ? obj(value) : obj(source.get(String(ref)));
  if (!record) return undefined;
  const picked: Record<string, unknown> = {};
  for (const [field, inner] of Object.entries(shape)) {
    const found = inner === true ? plain(record[field]) : pick(source, record[field], inner);
    if (found !== undefined) picked[field] = found;
  }
  return picked;
}

interface Fiber {
  return?: Fiber | null;
  child?: Fiber | null;
  sibling?: Fiber | null;
  stateNode?: { current?: Fiber } | null;
  memoizedProps?: { router?: unknown; value?: unknown } | null;
}

/** The router is near the top of X's tree; past this many components it isn't where it was. */
const MAX_FIBERS = 10_000;

function isRouter(candidate: unknown): candidate is Router {
  try {
    const router = candidate as Router | undefined;
    return typeof router?.options?.context?.relayEnvironment?.getStore === 'function';
  } catch {
    return false; // Something else entirely, that minds being looked at.
  }
}

/** X's router, by way of the component tree React hangs on the elements it draws. */
function findRouter(): Router | undefined {
  for (const el of [document, document.querySelector('main'), document.querySelector('article')]) {
    if (!el) continue;
    for (const key of Object.keys(el)) {
      if (!/^__react(?:Container|Fiber)\$/.test(key)) continue;
      let top = (el as unknown as Record<string, Fiber | undefined>)[key];
      for (let i = 0; top?.return && i < MAX_FIBERS; i++) top = top.return;
      // React keeps two versions of the tree: the root knows which one is on the page.
      const root = top?.stateNode?.current;
      const tree = new Set<Fiber>(root ? [root] : []);
      // Nearest the root first. A Set hands out what is added to it on the way.
      for (const { memoizedProps, child, sibling } of tree) {
        if (isRouter(memoizedProps?.router)) return memoizedProps.router;
        if (isRouter(memoizedProps?.value)) return memoizedProps.value;
        if (tree.size > MAX_FIBERS) continue;
        if (child) tree.add(child);
        if (sibling) tree.add(sibling);
      }
    }
  }
  return undefined;
}

/** What the records say, gathered in one pass over them. */
class Index {
  /** Post id → the timeline items that show it: as itself, or reposted. */
  readonly items = new Map<string, string[]>();
  /** Post id → its conversation, and that one's posts. */
  readonly conversation = new Map<string, Set<string>>();
  /** Posts whose timeline entry has an ad's id. */
  readonly ads = new Set<string>();
  /** Cursor → its type. */
  readonly cursors = new Map<string, unknown>();
  readonly source: Source;
  readonly size: number;

  constructor(source: Source, ids: string[]) {
    this.source = source;
    this.size = ids.length;
    const conversations = new Map<string, Set<string>>();
    const shown: string[][] = [];
    for (const id of ids) {
      const record = obj(source.get(id));
      if (!record) continue;
      const ad = str(record.entry_id)?.match(/promoted-tweet-(\d+)/)?.[1];
      if (ad) this.ads.add(ad);
      if (record.__typename === 'TimelineTimelineCursor') {
        const cursor = str(record.value);
        if (cursor) this.cursors.set(cursor, record.cursor_type);
      }
      if (record.__typename !== 'TimelineTweet') continue;
      const held = obj(obj(pickOne(source, record, itemIds))?.tweet_results);
      const about = obj(unwrap(held?.result)?.legacy);
      const posts = [heldId(held), heldId(about?.retweeted_status_results)].filter(
        (post) => post !== undefined,
      );
      shown.push(posts);
      const name = str(about?.conversation_id_str);
      const conversation = (name && conversations.get(name)) || new Set<string>();
      if (name) conversations.set(name, conversation);
      for (const post of posts) {
        this.items.set(post, [...(this.items.get(post) ?? []), id]);
        this.conversation.set(post, conversation.add(post));
      }
    }
    // A promoted repost shows the original, so that one is the ad too.
    for (const posts of shown) {
      if (posts.some((id) => this.ads.has(id))) for (const id of posts) this.ads.add(id);
    }
  }

  /**
   * Whether a post is an ad: any item says so. Undefined when no item has it, or one that does
   * doesn't say: then it could be.
   */
  isAd(id: string): boolean | undefined {
    if (this.ads.has(id)) return true;
    const said = this.items
      .get(id)
      ?.map((item) => obj(this.source.get(item))?.promoted_metadata)
      .filter((promoted) => promoted !== null);
    if (!said) return undefined;
    if (said.some((promoted) => promoted !== undefined)) return true;
    return said.length ? undefined : false;
  }
}

export class XStore {
  private router: Router | undefined;
  private index: Index | undefined;

  /**
   * The store's records, gone through again only when there are more or fewer of them than last
   * time, or when `again` says to. Undefined until X's code has started.
   */
  private read(again: boolean): Index | undefined {
    this.router ??= findRouter();
    const source = this.router?.options.context.relayEnvironment.getStore().getSource();
    if (!source) return undefined;
    const ids = source.getRecordIDs();
    const same = this.index?.source === source && this.index.size === ids.length;
    if (!same || again) this.index = new Index(source, ids);
    return this.index;
  }

  /**
   * What the store has on these posts, and on the rest of their conversations: whether a reply is
   * noise can depend on an answer further down that isn't on the page yet. A post that may be an
   * ad is left out.
   */
  posts(ids: string[]): { tweets: TweetMeta[]; users: UserMeta[] } {
    try {
      const index = this.read(false);
      if (index) {
        const wanted = new Set(ids.flatMap((id) => [id, ...(index.conversation.get(id) ?? [])]));
        const items = new Set([...wanted].flatMap((id) => index.items.get(id) ?? []));
        const response = [...items].map((id) => pickOne(index.source, { __ref: id }, item));
        const tweets = extractTweets(response).filter((tweet) => {
          const ad = index.isAd(tweet.id);
          if (ad) tweet.promoted = true;
          return ad !== undefined;
        });
        return { tweets, users: tweets.length ? extractUsers(response) : [] };
      }
    } catch (error) {
      debug('Store: could not read posts', error);
    }
    return { tweets: [], users: [] };
  }

  /** Whether a cursor is one for the next page down. */
  isBottom(cursor: string): boolean {
    try {
      const index = this.index?.cursors.has(cursor) ? this.index : this.read(true);
      return index?.cursors.get(cursor) === 'Bottom';
    } catch (error) {
      debug('Store: could not look up a cursor', error);
      return false;
    }
  }
}
