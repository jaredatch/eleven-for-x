import { writeFollowingPopularOverride } from '../../core/bridge.ts';
import { watch } from '../../core/dom.ts';
import { defineFeature, type FeatureContext } from '../../core/feature.ts';
import type { Route } from '../../core/route.ts';
import { xPage } from '../../x/page.ts';
import { newHomeTab, sel } from '../../x/selectors.ts';
import { watchSortMenu } from './sort-menu.ts';

/**
 * The Home arrival already handled on this page. Kept outside a single run() so restarting the
 * feature (e.g. changing Following order while on Home) does not re-select Following after the
 * reader chose For you by hand; a real navigation produces a new Route and clears it.
 */
let handledArrival: Route | undefined;

const usableTab = (tab: HTMLElement | null) =>
  tab && !tab.matches('a[href]') && tab.getAttribute('aria-disabled') !== 'true' ? tab : undefined;

/**
 * Home's For you and Following tabs within one tablist, once the tablist is usable and settled
 * (has a selected tab). Returns undefined while tabs are missing, unusable, or not yet settled.
 */
function findNewHomeTabs(
  tablist: Element,
): { forYou: HTMLElement; following: HTMLElement } | undefined {
  const forYou = usableTab(tablist.querySelector<HTMLElement>(newHomeTab('for-you')));
  const following = usableTab(tablist.querySelector<HTMLElement>(newHomeTab('following')));
  if (!forYou || !following) return undefined;
  if (!tablist.querySelector('[role="tab"][aria-selected="true"]')) return undefined;
  return { forYou, following };
}

function watchOpenHome(ctx: Pick<FeatureContext, 'onRoute'>): () => void {
  // Switch once per arrival on Home, so choosing For you by hand still works. A wait for
  // tabs that never came (the reader left first) ends with the page it was for.
  let waiting: AbortController | undefined;
  ctx.onRoute((route) => {
    waiting?.abort();
    waiting = undefined;
    if (route.name !== 'home') {
      handledArrival = undefined;
      return;
    }
    if (route === handledArrival) return;
    const arrival = new AbortController();
    waiting = arrival;
    if (xPage().client === 'new') {
      const observed = new Set<Element>();
      const tryTablist = (tablist: Element) => {
        if (arrival.signal.aborted || location.pathname !== route.path) return;
        const pair = findNewHomeTabs(tablist);
        if (!pair) return;
        handledArrival = route;
        arrival.abort();
        if (pair.forYou.getAttribute('aria-selected') === 'true') pair.following.click();
      };
      const observer = new MutationObserver(() => {
        for (const tablist of observed) {
          tryTablist(tablist);
          if (arrival.signal.aborted) break;
        }
      });
      arrival.signal.addEventListener('abort', () => {
        observer.disconnect();
        observed.clear();
      });
      watch(
        '[role="tablist"]',
        (tablist) => {
          tryTablist(tablist);
          if (arrival.signal.aborted || observed.has(tablist)) return;
          observed.add(tablist);
          observer.observe(tablist, {
            childList: true,
            subtree: true,
            attributes: true,
            attributeFilter: ['aria-selected', 'aria-disabled'],
          });
        },
        arrival.signal,
      );
      return;
    }
    watch(
      sel.homeTabs,
      (tabs) => {
        if (arrival.signal.aborted || location.pathname !== route.path) return;
        const [forYou, following] = tabs.querySelectorAll<HTMLElement>(
          ':scope > div > [role="tab"]',
        );
        // The route changes before X swaps the page, so the tabs of the page being left (a
        // profile, search, notifications) can still be here. Theirs are links; Home's are not.
        if (!forYou || forYou.matches('a[href]')) return;
        handledArrival = route;
        arrival.abort();
        if (forYou.getAttribute('aria-selected') === 'true') following?.click();
      },
      arrival.signal,
    );
  });
  return () => waiting?.abort();
}

export default defineFeature({
  id: 'following',
  name: 'Following',
  description: 'Which tab Home opens on, and the order Following is in.',
  // Three independent choices. The order and the hidden tab press nothing of X's; opening on
  // Following does (it selects X's tab), so it is its own switch and off for a new install.
  default: 'options',
  newClient: true,
  keywords: ['for you', 'chronological', 'latest', 'algorithm', 'home', 'recent'],
  options: {
    open: {
      type: 'toggle',
      default: false,
      label: 'Open Home on Following',
      description: 'Instead of For you. You can still pick For you by hand.',
    },
    sort: {
      type: 'choice',
      default: 'popular',
      label: 'Following order',
      description:
        'Popular is X’s ranking. Recent is newest first; picking Popular in X’s own menu wins until you close the tab.',
      neutral: 'popular',
      choices: [
        { value: 'popular', label: 'Popular' },
        { value: 'recent', label: 'Recent' },
      ],
    },
    hideForYou: { type: 'toggle', default: false, label: 'Hide the For you tab' },
  },
  page: (options) => ({ followingRecent: options.sort === 'recent' }),
  run(ctx) {
    const cleanups: (() => void)[] = [];
    if (ctx.options.open) cleanups.push(watchOpenHome(ctx));
    // Old client only: X's new-client Following sort menu has not been mapped yet.
    if (xPage().client === 'old') {
      if (ctx.options.sort === 'recent') cleanups.push(watchSortMenu(ctx));
      else writeFollowingPopularOverride(false);
    }
    if (!cleanups.length) return;
    return () => {
      for (const stop of cleanups) stop();
    };
  },
});
