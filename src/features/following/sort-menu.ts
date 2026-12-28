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
const LAYERS = '#layers';

export interface FollowingSortMenu {
  menu: HTMLElement;
  /** First row: X's ranked order ("Popular"). Rows go by position, never visible text. */
  popular: HTMLElement;
  /** Second row: chronological order ("Recent"). */
  recent: HTMLElement;
  /** Which row currently holds X's own check SVG. */
  checked: FollowingOrder;
}

export interface WatchSortMenuOptions {
  isTrusted?: (event: Event) => boolean;
  reload?: () => void;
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

/** Whether `el` or any ancestor up to (excluding) `boundary` carries a `data-testid`. */
function hasTestIdUpTo(el: Element, boundary: Element): boolean {
  for (let cur: Element | null = el; cur && cur !== boundary; cur = cur.parentElement) {
    if (cur.hasAttribute('data-testid')) return true;
  }
  return false;
}

/** Checks a single `[role="menu"]` candidate's own structure, without checking uniqueness. */
function matchCandidate(menu: Element, layers: Element): FollowingSortMenu | undefined {
  if (!(menu instanceof HTMLElement) || !menu.matches('[role="menu"]')) return undefined;
  if (hasTestIdUpTo(menu, layers)) return undefined;
  const items = [...menu.querySelectorAll<HTMLElement>('[role="menuitem"]')];
  if (items.length !== 2) return undefined;
  const [popular, recent] = items;
  if (!popular || !recent || popular.contains(recent) || recent.contains(popular)) return undefined;
  // The menu itself, its ancestors inside `#layers`, and its two rows have no `data-testid`.
  // X does wrap the rows in a `[data-testid="Dropdown"]` inside `[role="menu"]`, so inner
  // wrappers between the menu and its rows are allowed.
  if (popular.hasAttribute('data-testid') || recent.hasAttribute('data-testid')) return undefined;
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

/**
 * Finds X's single open old-client Following sort menu under `#layers`: no `data-testid` on the
 * `[role="menu"]`, its ancestors inside `#layers`, or its two `[role="menuitem"]` rows (X wraps
 * the rows in an inner `[data-testid="Dropdown"]` beside a non-`menuitem` heading), and exactly
 * one check `svg` between the two rows, while the Following tab is expanded. Rejects if more than
 * one candidate menu is open at once. Rows go by position (index 0 Popular, index 1 Recent), as
 * the two mute rows do in `post-menus`, never by visible text.
 */
function findActiveSortMenu(): FollowingSortMenu | undefined {
  if (xPage().client !== 'old') return undefined;
  if (!expandedFollowingTab()) return undefined;
  const layers = document.getElementById('layers');
  if (!layers) return undefined;
  let found: FollowingSortMenu | undefined;
  for (const menu of layers.querySelectorAll('[role="menu"]')) {
    const candidate = matchCandidate(menu, layers);
    if (!candidate) continue;
    if (found) return undefined; // Ambiguous: more than one candidate is open.
    found = candidate;
  }
  return found;
}

export function matchSortMenu(menu: Element | null | undefined): FollowingSortMenu | undefined {
  if (!menu) return undefined;
  const active = findActiveSortMenu();
  return active?.menu === menu ? active : undefined;
}

function setAttr(el: Element, name: string, value: string) {
  if (el.getAttribute(name) !== value) el.setAttribute(name, value);
}

function isDisabled(item: HTMLElement): boolean {
  return (
    item.matches(':disabled') ||
    item.closest('[aria-disabled="true"], [disabled], [inert]') !== null
  );
}

function hasModifier(event: MouseEvent | KeyboardEvent): boolean {
  return event.metaKey || event.ctrlKey || event.altKey || event.shiftKey;
}

/**
 * Watches X's old-client Following sort menu while `following.sort` is `'recent'`:
 * - Keeps the menu's check truthful while Eleven is rewriting `enableRanking` to `false`.
 * - Listens for real (trusted) picks of Popular (row 1) or Recent (row 2) on the single matched
 *   menu element, saving a tab-scoped override in `sessionStorage` and telling the page script
 *   immediately.
 * - Shows a toast with a Reload action if X does not issue its own first-page Following request
 *   shortly after a Popular pick.
 */
export function watchSortMenu(
  ctx: Pick<FeatureContext, 'signal' | 'watch' | 'onRoute'>,
  options: WatchSortMenuOptions = {},
): () => void {
  const isTrusted = options.isTrusted ?? ((event: Event) => event.isTrusted);
  const reload = options.reload ?? (() => location.reload());

  let popularOverride = readFollowingPopularOverride();
  // Whether the currently displayed Following timeline's first page was loaded in Popular order.
  // Only updated on first-page responses so a ranked cursor page never suppresses the reload toast.
  let firstPagePopular = popularOverride && followingOrder() === 'popular';
  let onHome = false;
  let toastTimer: ReturnType<typeof setTimeout> | undefined;
  let dismissToast: (() => void) | undefined;
  /** The single matched Following sort menu element, shared by tagging and activation. */
  let activeMenu: FollowingSortMenu | undefined;
  /** References to the currently tagged menu and rows, cleared directly even if detached. */
  let tagged: FollowingSortMenu | undefined;

  const cancelToast = () => {
    if (toastTimer !== undefined) {
      clearTimeout(toastTimer);
      toastTimer = undefined;
    }
    dismissToast?.();
    dismissToast = undefined;
  };

  const clearTagged = () => {
    if (!tagged) return;
    tagged.menu.removeAttribute(MENU_ATTR);
    tagged.popular.removeAttribute(ROW_ATTR);
    tagged.recent.removeAttribute(ROW_ATTR);
    tagged = undefined;
  };

  const setTagged = (next: FollowingSortMenu | undefined) => {
    if (
      tagged &&
      next &&
      tagged.menu === next.menu &&
      tagged.popular === next.popular &&
      tagged.recent === next.recent
    ) {
      setAttr(next.menu, MENU_ATTR, 'recent');
      setAttr(next.popular, ROW_ATTR, 'hide');
      setAttr(next.recent, ROW_ATTR, 'show');
      return;
    }
    clearTagged();
    if (!next) return;
    tagged = next;
    setAttr(next.menu, MENU_ATTR, 'recent');
    setAttr(next.popular, ROW_ATTR, 'hide');
    setAttr(next.recent, ROW_ATTR, 'show');
  };

  const syncOpenMenus = () => {
    activeMenu = onHome ? findActiveSortMenu() : undefined;
    if (activeMenu && !popularOverride && activeMenu.checked === 'popular') {
      setTagged(activeMenu);
    } else {
      clearTagged();
    }
  };

  const observedTablists = new WeakSet<Element>();
  const tabObserver = new MutationObserver(syncOpenMenus);
  const observedLayers = new WeakSet<Element>();
  // Observe childList/subtree and data-testid on #layers (never data-eleven-* attributes) so menu
  // mounts, removals, check moves and ambiguity changes all re-sync without looping.
  const layersObserver = new MutationObserver(syncOpenMenus);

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

  ctx.watch(LAYERS, (layers) => {
    if (!observedLayers.has(layers)) {
      observedLayers.add(layers);
      layersObserver.observe(layers, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ['data-testid'],
      });
    }
    syncOpenMenus();
  });

  ctx.onRoute((route) => {
    onHome = route.name === 'home';
    if (!onHome) cancelToast();
    syncOpenMenus();
  });

  // Cancel the reload toast only when X itself sends a first-page Following request (never on a
  // cursor page, where page 1 on screen is still newest first).
  receive<FollowingOrder | undefined>(
    events.followingFirstPage,
    (order) => {
      if (order === 'popular') {
        firstPagePopular = true;
        cancelToast();
      } else if (order === 'recent') {
        firstPagePopular = false;
      } else {
        cancelToast();
      }
    },
    ctx.signal,
  );

  const pickFromEvent = (event: Event) => {
    if (!onHome || event.defaultPrevented || !isTrusted(event)) return;
    const target = event.target instanceof Element ? event.target : null;
    const item = target?.closest<HTMLElement>('[role="menuitem"]');
    if (!item || isDisabled(item)) return;
    // Re-sync so a newly mounted or second open menu is accounted for before matching.
    syncOpenMenus();
    const matched = activeMenu;
    if (!matched?.menu.contains(item)) return;

    if (item === matched.popular) {
      popularOverride = true;
      writeFollowingPopularOverride(true);
      send(events.followingOverride, true);
      clearTagged();
      if (!firstPagePopular && toastTimer === undefined) {
        toastTimer = setTimeout(() => {
          toastTimer = undefined;
          if (ctx.signal.aborted || !onHome || !popularOverride || firstPagePopular) return;
          dismissToast = toast('Following switches to Popular when X next loads it.', {
            label: 'Reload',
            onClick: reload,
          });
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

  // Capture phase so the page script hears about the pick before X's own handler runs: when X's
  // own check is on Recent (row 2) and the reader picks Popular (row 1), X synchronously starts a
  // fresh first-page HomeLatestTimeline with ranking on, which must go out unrewritten.
  // Keyboard path (Enter on keydown, Space on keyup, matching React Native Web pressables) is
  // unverified live.
  document.addEventListener(
    'click',
    (event) => {
      if (event.button !== 0 || hasModifier(event)) return;
      pickFromEvent(event);
    },
    { capture: true, signal: ctx.signal },
  );
  document.addEventListener(
    'keydown',
    (event) => {
      if (event.key !== 'Enter' || event.repeat || hasModifier(event)) return;
      pickFromEvent(event);
    },
    { capture: true, signal: ctx.signal },
  );
  document.addEventListener(
    'keyup',
    (event) => {
      if (event.key !== ' ' || hasModifier(event)) return;
      pickFromEvent(event);
    },
    { capture: true, signal: ctx.signal },
  );

  return () => {
    cancelToast();
    tabObserver.disconnect();
    layersObserver.disconnect();
    activeMenu = undefined;
    clearTagged();
  };
}
