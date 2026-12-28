import { getTweet, repliesUnder, type TweetMeta } from '../../core/tweets.ts';

export interface FollowView {
  /** All loaded non-ad replies under the focal post. */
  loaded: Set<string>;
  /** Loaded replies from followed accounts (`following === true`), other than author and reader. */
  followed: number;
  /**
   * Replies kept while the view is on: followed accounts, the post's author, the reader, replies
   * whose author's follow state X didn't send, and every loaded reply on the path between the post
   * and a kept reply.
   */
  kept: Set<string>;
}

export const EMPTY_FOLLOW_VIEW: FollowView = {
  loaded: new Set(),
  followed: 0,
  kept: new Set(),
};

/**
 * Works out the "People you follow" view of a post's replies from X's loaded data.
 * `extraIds` adds detached replies mounted below the focused post whose intermediate parent X
 * hasn't sent; stand-alone posts, ads, and chains with conflicting conversation ids (compared
 * against the focal post and within the chain itself) are rejected.
 */
export function computeFollowView(
  rootId: string,
  author: string,
  authorId: string | undefined,
  viewer: string | undefined,
  extraIds: ReadonlySet<string> = new Set(),
): FollowView {
  const root = getTweet(rootId);
  let rootConversation = root?.conversationId;
  const skip = (tweet: TweetMeta) => !!tweet.promoted || !!tweet.repostOf;

  // The focal post and everything above it in its own thread are never replies under it.
  const above = new Set<string>([rootId]);
  let up = root?.replyToId;
  while (up && !above.has(up)) {
    above.add(up);
    const meta = getTweet(up);
    rootConversation ??= meta?.conversationId;
    up = meta?.replyToId;
  }

  const byId = new Map<string, TweetMeta>();
  // Track each node's established conversation id so two different known conversation ids within a
  // chain conflict even when the focal post's own conversation id is unknown.
  const addSubtree = (from: string, initialConv: string | undefined) => {
    const convOf = new Map<string, string | undefined>([[from, initialConv]]);
    const blocked = new Set<string>();
    for (const tweet of repliesUnder(from)) {
      const parent = tweet.replyToId;
      if (above.has(tweet.id) || (parent !== undefined && blocked.has(parent))) {
        blocked.add(tweet.id);
        continue;
      }
      const expected = parent !== undefined ? convOf.get(parent) : initialConv;
      if (expected && tweet.conversationId && tweet.conversationId !== expected) {
        blocked.add(tweet.id);
        continue;
      }
      convOf.set(tweet.id, expected ?? tweet.conversationId);
      if (!skip(tweet)) byId.set(tweet.id, tweet);
    }
  };
  addSubtree(rootId, rootConversation);

  /**
   * Returns the loaded reply chain (starting at `tweet`) and its established conversation id if
   * `tweet` can belong under `rootId`: either its `replyToId` chain reaches `rootId`, or it stops
   * at an unloaded parent without conflicting on `conversationId`. A stand-alone post, a chain
   * ending at another root post, a chain joining above `rootId`, a cycle, or two different known
   * conversation ids along the chain returns undefined.
   */
  const detachedChain = (
    tweet: TweetMeta,
  ): { chain: TweetMeta[]; conv: string | undefined } | undefined => {
    if (!tweet.replyToId) return undefined;
    const chain: TweetMeta[] = [];
    const visited = new Set<string>();
    let conv = rootConversation;
    let cur: TweetMeta | undefined = tweet;
    while (cur) {
      if (visited.has(cur.id) || above.has(cur.id)) return undefined;
      if (conv && cur.conversationId && cur.conversationId !== conv) return undefined;
      conv ??= cur.conversationId;
      visited.add(cur.id);
      if (!skip(cur)) chain.push(cur);
      const parent = cur.replyToId;
      if (!parent) return undefined; // Known to end at a different stand-alone post.
      if (parent === rootId) return { chain, conv };
      if (above.has(parent)) return undefined; // Joins the thread above rootId.
      if (visited.has(parent)) return undefined; // Cycle that never reaches rootId.
      cur = getTweet(parent);
    }
    // Stopped at an unloaded parent with no conflicting conversation id.
    return { chain, conv };
  };

  for (const id of extraIds) {
    if (above.has(id) || byId.has(id)) continue;
    const tweet = getTweet(id);
    if (!tweet || skip(tweet)) continue;
    const found = detachedChain(tweet);
    if (!found) continue;
    for (const item of found.chain) {
      if (!byId.has(item.id)) {
        byId.set(item.id, item);
        addSubtree(item.id, found.conv);
      }
    }
  }

  let followed = 0;
  const kept = new Set<string>();
  const authorLower = author.toLowerCase();
  const viewerLower = viewer?.toLowerCase();

  for (const [id, reply] of byId) {
    const handle = reply.handle.toLowerCase();
    const isAuthor =
      (!!authorId && reply.authorId === authorId) || (!!authorLower && handle === authorLower);
    const isViewer = !!viewerLower && handle === viewerLower;
    if (reply.following === true && !isAuthor && !isViewer) followed++;
    if (reply.following === true || reply.following === undefined || isAuthor || isViewer) {
      kept.add(id);
    }
  }

  // Keep every loaded reply on the path between the focal post and a kept reply, so no kept reply
  // loses what it answers. End cycles with a visited set rather than a depth cap.
  for (const id of [...kept]) {
    const visited = new Set<string>([id]);
    let parent = byId.get(id)?.replyToId;
    while (parent && !above.has(parent) && !kept.has(parent) && !visited.has(parent)) {
      visited.add(parent);
      const meta = byId.get(parent);
      if (!meta) break;
      kept.add(parent);
      parent = meta.replyToId;
    }
  }

  return { loaded: new Set(byId.keys()), followed, kept };
}
