import {
  events,
  readFollowingPopularOverride,
  receive,
  send,
  writeFollowingPopularOverride,
} from '../../core/bridge.ts';
import type { FeatureContext } from '../../core/feature.ts';
import { parseRoute } from '../../core/route.ts';
import { type FollowingOrder, followingOrder } from '../../core/tweets.ts';
import { toast } from '../../ui/toast.ts';
import { xPage } from '../../x/page.ts';
import { sel } from '../../x/selectors.ts';

/** How long to wait for X to send its own Following first-page request after picking Popular. */
export const POPULAR_TOAST_DELAY_MS = 2000;

const MENU_ATTR = 'data-eleven-following-sort';
const ROW_ATTR = 'data-eleven-sort-check';
const LAYERS_MENU = '#layers [role="menu"]';
const LAYERS_MENUITEM = '#layers [role="menuitem"]';

export interface FollowingSortMenu {
  menu: HTMLElement;
  /** First row: X's ranked order ("Popular"). Rows go by position, never visible text. */
  popular: HTMLElement;
  /** Second row: chronological order ("Recent"). */
  recent: HTMLElement;
  /** Which row currently holds X's own check SVG. */
  checked: FollowingOrder;
}

/**
 * Home's Following tab on X's old client while its sort menu is open. Returns undefined on any
 * other route, on link tabs (profiles, search, notifications), or when the tab is not expanded.
 */
function expandedFollowingTab(): HTMLElement | undefined {
  if (parseRoute(location.pathname).name !== 'home') return undefined;
  const tablist = document.querySelector(sel.homeTabs);
  if (!tablist) return undefined;
  const [forYou, following] = tablist.querySelectorAll<HTMLElement>(':scope > div > [role="tab"]');
  if (!forYou || !following || forYou.matches('a[href]') || following.matches('a[href]')) {
    return undefined;
  }
  if (
    following.getAttribute('aria-selected') !== 'true' ||
    following.getAttribute('aria-haspopup') !== 'menu' ||
    following.getAttribute('aria-expanded') !== 'true'
  ) {
    return undefined;
  }
  return following;
}

/**
 * Matches X's old-client Following sort menu under `#layers`, telling it apart from post menus,
 * Share menus and the account menu by the Following tab's expanded state and by its shape
 * (exactly two `[role="menuitem"]` rows, exactly one check `svg` between them). Rows are
 * identified by position (index 0 Popular, index 1 Recent), as the two mute rows are in
 * `post-menus`, never by visible text.
 */
export function matchSortMenu(menu: Element | null | undefined): FollowingSortMenu | undefined {
  if (xPage().client !== 'old') return undefined;
  if (
    !(menu instanceof HTMLElement) ||
    !menu.matches('[role="menu"]') ||
    !menu.closest('#layers')
  ) {
    return undefined;
  }
  if (!expandedFollowingTab()) return undefined;
  const items = [...menu.querySelectorAll<HTMLElement>('[role="menuitem"]')];
  if (items.length !== 2) return undefined;
  const [popular, recent] = items;
  if (!popular || !recent || popular.contains(recent) || recent.contains(popular)) return undefined;
  const popularSvgs = popular.querySelectorAll('svg').length;
  const recentSvgs = recent.querySelectorAll('svg').length;
  if (popularSvgs === 1 && recentSvgs === 0) {
    return { menu, popular, recent, checked: 'popular' };
  }
  if (popularSvgs === 0 && recentSvgs === 1) {
    return { menu, popular, recent, checked: 'recent' };
  }
  return undefined;
}

function setAttr(el: Element, name: string, value: string) {
  if (el.getAttribute(name) !== value) el.setAttribute(name, value);
}

function tagSortMenu(matched: FollowingSortMenu) {
  setAttr(matched.menu, MENU_ATTR, 'recent');
  setAttr(matched.popular, ROW_ATTR, 'hide');
  setAttr(matched.recent, ROW_ATTR, 'show');
}

function untagSortMenu(menu: Element) {
  if (menu.hasAttribute(MENU_ATTR)) menu.removeAttribute(MENU_ATTR);
  for (const row of menu.querySelectorAll(`[${ROW_ATTR}]`)) row.removeAttribute(ROW_ATTR);
}

function clearAllTags() {
  for (const menu of document.querySelectorAll(`[${MENU_ATTR}]`)) menu.removeAttribute(MENU_ATTR);
  for (const row of document.querySelectorAll(`[${ROW_ATTR}]`)) row.removeAttribute(ROW_ATTR);
}

/**
 * Watches X's old-client Following sort menu while `following.sort` is `'recent'`:
 * - Keeps the menu's check truthful while Eleven is rewriting `enableRanking` to `false`.
 * - Listens for real (trusted) picks of Popular (row 1) or Recent (row 2), saving a tab-scoped
 *   override in `sessionStorage` and telling the page script immediately.
 * - Shows a toast if X does not issue its own first-page Following request shortly after a
 *   Popular pick.
 */
export function watchSortMenu(
  ctx: Pick<FeatureContext, 'signal' | 'watch' | 'onRoute'>,
  isTrusted: (event: Event) => boolean = (event) => event.isTrusted,
): () => void {
  let popularOverride = readFollowingPopularOverride();
  let onHome = false;
  let toastTimer: ReturnType<typeof setTimeout> | undefined;

  const cancelToast = () => {
    if (toastTimer === undefined) return;
    clearTimeout(toastTimer);
    toastTimer = undefined;
  };

  const syncOpenMenus = () => {
    const candidates = new Set<Element>([
      ...document.querySelectorAll(LAYERS_MENU),
      ...document.querySelectorAll(`[${MENU_ATTR}]`),
    ]);
    for (const menu of candidates) {
      if (onHome && !popularOverride) {
        const matched = matchSortMenu(menu);
        if (matched?.checked === 'popular') {
          tagSortMenu(matched);
          continue;
        }
      }
      untagSortMenu(menu);
    }
  };

  const observedTablists = new WeakSet<Element>();
  const tabObserver = new MutationObserver(syncOpenMenus);
  const observedMenus = new WeakSet<Element>();
  // Observe only childList/subtree on open menus so setting data-eleven-* attributes never loops.
  const menuObserver = new MutationObserver(syncOpenMenus);

  ctx.watch(sel.homeTabs, (tablist) => {
    if (!observedTablists.has(tablist)) {
      observedTablists.add(tablist);
      tabObserver.observe(tablist, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ['aria-expanded', 'aria-selected'],
      });
    }
    syncOpenMenus();
  });

  ctx.watch(LAYERS_MENU, (menu) => {
    if (!observedMenus.has(menu)) {
      observedMenus.add(menu);
      menuObserver.observe(menu, { childList: true, subtree: true });
    }
    syncOpenMenus();
  });

  ctx.watch(LAYERS_MENUITEM, () => syncOpenMenus());

  ctx.onRoute((route) => {
    onHome = route.name === 'home';
    if (!onHome) cancelToast();
    syncOpenMenus();
  });

  // If X sends its own first-page Following request after a Popular pick, no toast is needed.
  receive<FollowingOrder | undefined>(
    events.followingFirstPage,
    (order) => {
      if (order !== 'recent') cancelToast();
    },
    ctx.signal,
  );

  const pickFromEvent = (event: Event) => {
    if (!onHome || !isTrusted(event)) return;
    const target = event.target instanceof Element ? event.target : null;
    const item = target?.closest<HTMLElement>('[role="menuitem"]');
    if (!item || item.getAttribute('aria-disabled') === 'true') return;
    const matched = matchSortMenu(item.closest('[role="menu"]'));
    if (!matched) return;

    if (item === matched.popular) {
      popularOverride = true;
      writeFollowingPopularOverride(true);
      send(events.followingOverride, true);
      untagSortMenu(matched.menu);
      if (followingOrder() !== 'popular' && toastTimer === undefined) {
        toastTimer = setTimeout(() => {
          toastTimer = undefined;
          if (ctx.signal.aborted || !onHome || !popularOverride) return;
          if (followingOrder() === 'popular') return;
          toast('Following will be in Popular order in this tab from the next load.');
        }, POPULAR_TOAST_DELAY_MS);
      }
    } else if (item === matched.recent) {
      popularOverride = false;
      writeFollowingPopularOverride(false);
      send(events.followingOverride, false);
      cancelToast();
      syncOpenMenus();
    }
  };

  // Capture phase so the page script hears about the pick before X's own click/key handler can
  // send a Following request or close the menu.
  document.addEventListener(
    'click',
    (event) => {
      if (event.button === 0) pickFromEvent(event);
    },
    { capture: true, signal: ctx.signal },
  );
  document.addEventListener(
    'keydown',
    (event) => {
      if (
        (event.key !== 'Enter' && event.key !== ' ') ||
        event.metaKey ||
        event.ctrlKey ||
        event.altKey ||
        event.repeat
      ) {
        return;
      }
      pickFromEvent(event);
    },
    { capture: true, signal: ctx.signal },
  );

  return () => {
    cancelToast();
    tabObserver.disconnect();
    menuObserver.disconnect();
    clearAllTags();
  };
}
