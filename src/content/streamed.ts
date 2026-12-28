import { events, type PacedSurface, send } from '../core/bridge.ts';
import type { FeatureContext } from '../core/feature.ts';
import type { Route } from '../core/route.ts';
import { getTweet } from '../core/tweets.ts';
import { xPage } from '../x/page.ts';
import { filterable } from '../x/surface.ts';

// The other half of page/store.ts. X's new client can have posts on the page that came with its
// HTML, without a response to read them from. This finds posts nothing is known about and asks the
// page script for them, once for all that were added together. What it finds arrives as if from a
// response (events.tweets) before the question returns, so before the page is painted.

/**
 * How often to ask for a post, and the pauses between: 50 ms, doubling up to a second, some 11
 * seconds in all. The posts are there before X's code has started, and so before its store is.
 */
const ROUNDS = 16;
const pause = (round: number) => Math.min(50 * 2 ** round, 1000);

const surfaceOf = (route: Route | undefined): PacedSurface | undefined => {
  if (!route) return undefined;
  if (route.name === 'status') return 'replies';
  if (route.name === 'search') return 'search';
  return 'timeline';
};

/** Start this before the features, so that they find a post's facts there when it is added. */
export function readStreamedPosts(
  ctx: Pick<FeatureContext, 'signal' | 'watch' | 'onRoute'>,
  surfaces: ReadonlySet<PacedSurface>,
) {
  const page = xPage();
  let route: Route | undefined;
  /** Posts asked for since the reader came to this page: once their rounds are up, that's it. */
  let asked = new Set<string>();

  const ask = (ids: string[], visit: Set<string>, round = 0) => {
    if (ctx.signal.aborted || visit !== asked) return;
    const missing = ids.filter((id) => !getTweet(id));
    if (!missing.length) return;
    send(events.postsWanted, missing);
    if (round + 1 < ROUNDS) setTimeout(() => ask(missing, visit, round + 1), pause(round));
  };

  const unknown = (el: Element) => {
    const id = page.idOf(el);
    return id && !getTweet(id) && !asked.has(id) ? id : undefined;
  };
  const look = () => {
    // Only on surfaces a running feature inspects, and where posts are filterable.
    const surface = surfaceOf(route);
    if (ctx.signal.aborted || !surface || !surfaces.has(surface) || !allowed(route)) return;
    const focused = page.focused();
    const posts = [...document.querySelectorAll(page.post), ...(focused ? [focused] : [])];
    const ids = [...new Set(posts.map(unknown).filter((id) => id !== undefined))];
    for (const id of ids) asked.add(id);
    ask(ids, asked);
  };
  const lookAt = (el: HTMLElement) => {
    if (unknown(el)) look();
  };
  /** Another page or tab. The features hear of it first: they judge posts by where they are. */
  const moved = () => {
    asked = new Set();
    queueMicrotask(look);
  };

  const allowed = filterable(ctx, moved);
  ctx.onRoute((next) => {
    route = next;
    moved();
  });
  ctx.watch(page.post, lookAt);
  ctx.watch(page.focusedPost, lookAt);
}
