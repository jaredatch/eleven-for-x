// Where posts may be collapsed or hidden for being on a list, a repost and so on, answered for
// each of X's clients like x/page.ts does.

import type { FeatureContext } from '../core/feature.ts';
import type { Route } from '../core/route.ts';
import { xPage } from './page.ts';

/** Home's own tabs on the new client. Pinned lists sit beside them, under names of their own. */
const homeTab = '[role="tab"][data-pinned-timeline]';
const homeTimelines = ['for-you', 'following'];

/**
 * A post's own page on the new client, with or without one of its photos open over it. The lists
 * of its quotes and reposts have an address under it too.
 */
const postPage = /^\/\w+\/status\/\d+\/?(?:(?:photo|video)\/\d+\/?)?$/;

/** A list's own timeline on the new client (not its members, followers or other sub-pages). */
const listPage = /^\/i\/lists\/\d+\/?$/;

/**
 * Profile tabs whose requests are known and held on the new client: posts, replies and reposts.
 * Likes, media, highlights, articles, followers and other sub-pages stay off.
 */
const profilePage = /^\/\w+(?:\/(?:with_replies|reposts))?\/?$/;

/**
 * Says whether a feature may filter posts on a route. The old client: anywhere. The new one: only
 * where X's requests for more are known and held (page/pace.ts) and its rows have been seen,
 * which is Home's For you and Following, lists, a profile's posts, replies and reposts tabs, a
 * post's page and search.
 *
 * Which of Home's tabs is open isn't in the address, so `changed` is called when that changes.
 * Until the tabs are there, Home could be showing a pinned list and nothing is filtered.
 */
export function filterable(
  ctx: Pick<FeatureContext, 'signal' | 'watch'>,
  changed: () => void,
): (route: Route | undefined) => boolean {
  if (xPage().client === 'old') return () => true;

  /** The open tab, as last seen: the tabs may leave the page while its posts stay. */
  let open: string | undefined;
  const look = () => {
    const tabs = [...document.querySelectorAll<HTMLElement>(homeTab)];
    if (!tabs.length) return false;
    const before = open;
    const selected = tabs.find((tab) => tab.getAttribute('aria-selected') === 'true');
    open = selected?.dataset.pinnedTimeline ?? 'other';
    return open !== before;
  };
  look(); // What is open now isn't a change.
  const follow = () => {
    if (look()) changed();
  };
  const observer = new MutationObserver(follow);
  ctx.signal.addEventListener('abort', () => observer.disconnect());
  ctx.watch(homeTab, (tab) => {
    observer.observe(tab, { attributes: true, attributeFilter: ['aria-selected'] });
    follow();
  });

  return (route) => {
    if (route?.name === 'home') {
      follow();
      return homeTimelines.includes(open ?? '');
    }
    return (
      route?.name === 'search' ||
      (route?.name === 'status' && postPage.test(route.path)) ||
      (route?.name === 'list' && listPage.test(route.path)) ||
      (route?.name === 'profile' && profilePage.test(route.path))
    );
  };
}

/**
 * The reader's own handle, in lowercase, for as long as a feature runs: undefined until X has
 * drawn its menu, which can be after the posts. `known` is called once it is there, to look again
 * at posts judged without it.
 */
export function followViewer(
  ctx: Pick<FeatureContext, 'watch'>,
  known: () => void,
): () => string | undefined {
  let viewer = xPage().viewer();
  const look = () => {
    if (viewer) return;
    viewer = xPage().viewer();
    if (viewer) known();
  };
  ctx.watch('nav a[href]', look);
  return () => {
    look();
    return viewer;
  };
}
