import { release, releaseAll, treat } from '../../core/collapse.ts';
import { tweetIdOf } from '../../core/dom.ts';
import { defineFeature } from '../../core/feature.ts';
import { filteredNote } from '../../core/stats.ts';
import { getTweet, type TweetMeta } from '../../core/tweets.ts';
import { sel, viewerHandle } from '../../x/selectors.ts';

const ID = 'stray-replies';

type Post = Pick<TweetMeta, 'id' | 'authorId' | 'handle' | 'following' | 'replyToId' | 'promoted'>;

/**
 * A reply to someone the reader doesn't follow, in a conversation nobody they follow is part of:
 * who it answers, and the ids of the loaded posts above it. X puts these in Home because the
 * reader follows whoever wrote the reply.
 *
 * The replier's own posts on the way up don't change that: a second reply under their first one
 * is the same stray conversation, and the whole of it goes with its last reply.
 *
 * Not a reply to the reader, a reply in a thread the replier started or someone the reader
 * follows (or may follow, when X didn't say) is part of, or one whose parent X didn't send
 * (nothing says who that is). Nor an ad, or a reply to one.
 */
export function strayReply(
  reply: Post,
  lookup: (id: string) => Post | undefined,
  viewer?: string,
): { to: string; above: string[] } | undefined {
  if (reply.promoted || !reply.replyToId || reply.handle.toLowerCase() === viewer) return undefined;
  const above: string[] = [];
  /** The nearest post above that someone else wrote, and the highest post X sent. */
  let answered: Post | undefined;
  let top: Post | undefined;
  for (let post = lookup(reply.replyToId); post && above.length < 100; ) {
    if (post.promoted) return undefined;
    const own = post.authorId === reply.authorId;
    if (!own && (post.following !== false || post.handle.toLowerCase() === viewer)) {
      return undefined;
    }
    if (!own) answered ??= post;
    above.push(post.id);
    top = post;
    post = post.replyToId ? lookup(post.replyToId) : undefined;
  }
  // Ending on the replier's own post, it is their thread, or X left out who they answered.
  if (!answered || !top || top.authorId === reply.authorId) return undefined;
  return { to: answered.handle, above };
}

export default defineFeature({
  id: ID,
  name: 'Replies to strangers',
  description:
    'Replies to people you don’t follow, which X adds to Home when someone you follow writes one. The post being answered goes with its reply.',
  default: false,
  keywords: ['replies', 'replying to', 'following', 'conversation', 'strangers', 'filter'],
  options: {
    replies: {
      type: 'choice',
      default: 'collapse',
      label: 'Stray replies',
      description: 'The post being replied to goes with its reply.',
      choices: [
        { value: 'collapse', label: 'Collapse' },
        { value: 'hide', label: 'Hide' },
      ],
    },
  },
  // Collapsed or hidden replies shorten the timeline, so X's infinite scroll there gets paced.
  page: () => ({ pace: ['timeline'] }),
  note: filteredNote(ID, ['stray reply', 'stray replies']),
  run(ctx) {
    let active = false;
    let scheduled = false;

    const idOf = (cell: HTMLElement) => {
      const article = cell.querySelector<HTMLElement>(sel.tweet);
      // A reposted reply is the reposts filter's to deal with.
      return article && !article.querySelector(sel.socialContext) ? tweetIdOf(article) : undefined;
    };

    const checkAll = () => {
      scheduled = false;
      const cells = [...document.querySelectorAll<HTMLElement>(sel.cell)];
      const kept = new Set<HTMLElement>();
      const viewer = viewerHandle();
      // Bottom up: a reply claims the posts above it before they are looked at themselves, so
      // a conversation gets one line, for its last reply.
      for (const cell of cells.reverse()) {
        if (kept.has(cell)) continue;
        const id = active ? idOf(cell) : undefined;
        const reply = id ? getTweet(id) : undefined;
        const stray = reply && strayReply(reply, getTweet, viewer);
        if (!id || !reply || !stray) continue;
        const label = `@${reply.handle} replied to @${stray.to} · show`;
        if (!treat(cell, ID, ctx.options.replies, label, id)) continue;
        kept.add(cell);
        // X puts the conversation directly above its reply.
        let above = cell.previousElementSibling as HTMLElement | null;
        for (; above; above = above.previousElementSibling as HTMLElement | null) {
          const aboveId = idOf(above);
          if (!aboveId || !stray.above.includes(aboveId)) break;
          if (treat(above, ID, 'hide', '', aboveId, id)) kept.add(above);
        }
      }
      for (const cell of cells) if (!kept.has(cell)) release(cell, ID);
    };
    // A conversation's cells mount one by one: look at them together.
    const schedule = () => {
      if (scheduled) return;
      scheduled = true;
      queueMicrotask(checkAll);
    };

    ctx.onRoute((route) => {
      active = route.name === 'home';
      checkAll();
    });
    ctx.onData(checkAll);
    ctx.watch(sel.cell, schedule);
    return () => {
      active = false;
      releaseAll(ID);
    };
  },
});
