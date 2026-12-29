// Following on both of X's clients: opening Home on Following, hiding the For you tab,
// Following order on the first request from the per-client cache, and followingOrder().

import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  cachedPageConfig,
  defaultPageConfig,
  events,
  FOLLOWING_POPULAR_KEY,
  PAGE_CONFIG_KEY,
  pageConfigKey,
  receive,
  send,
} from '../src/core/bridge.ts';
import { present } from '../src/core/classes.ts';
import { h, svg, watch } from '../src/core/dom.ts';
import { type FeatureContext, settingsOn, supports } from '../src/core/feature.ts';
import { parseRoute, type Route } from '../src/core/route.ts';
import { resolve } from '../src/core/settings.ts';
import { setFollowingOrder } from '../src/core/tweets.ts';
import following from '../src/features/following/index.ts';
import { matchSortMenu, watchSortMenu } from '../src/features/following/sort-menu.ts';
import { features } from '../src/features/index.ts';
import { toast } from '../src/ui/toast.ts';
import { setXPage } from '../src/x/page.ts';

const css = readFileSync('src/features/following/style.css', 'utf8');
const root = document.documentElement;
const tick = () => new Promise((resolve) => setTimeout(resolve));

function newClientTabs(selected: string, extras: string[] = []) {
  const names = ['for-you', 'following', ...extras];
  const tabs = new Map<string, HTMLButtonElement>();
  const list = h(
    'div',
    { role: 'tablist' },
    ...names.map((name) => {
      const tab = h(
        'button',
        {
          role: 'tab',
          'data-pinned-timeline': name,
          'aria-selected': String(name === selected),
        },
        name,
      );
      tabs.set(name, tab);
      return tab;
    }),
  );
  return { list, tabs };
}

function oldClientTabs(selectedIndex: number, asLinks = false) {
  const names = ['For you', 'Following'];
  const tabs = names.map((name, i) =>
    asLinks
      ? h('a', { href: `/${i}`, role: 'tab', 'aria-selected': String(i === selectedIndex) }, name)
      : h('div', { role: 'tab', 'aria-selected': String(i === selectedIndex) }, name),
  );
  const col = h(
    'div',
    { 'data-testid': 'primaryColumn' },
    h('nav', {}, h('div', { role: 'tablist' }, ...tabs.map((tab) => h('div', {}, tab)))),
  );
  return { col, tabs };
}

function startFeature(
  options: { open: boolean; sort: 'popular' | 'recent'; hideForYou: boolean },
  initialPath: string,
  sharedRoute?: Route,
) {
  history.replaceState(null, '', initialPath);
  const controller = new AbortController();
  const routeListeners = new Set<(route: Route) => void>();
  let current = sharedRoute ?? parseRoute(initialPath);
  const ctx: FeatureContext<NonNullable<typeof following.options>> = {
    options,
    signal: controller.signal,
    watch: (selector, cb) => watch(selector, cb, controller.signal),
    onRoute: (cb) => {
      routeListeners.add(cb);
      cb(current);
    },
    onData: () => {},
  };
  const cleanup = following.run?.(ctx);
  return {
    get route() {
      return current;
    },
    navigate(path: string) {
      history.replaceState(null, '', path);
      current = parseRoute(path);
      for (const cb of routeListeners) cb(current);
    },
    stop() {
      controller.abort();
      cleanup?.();
    },
  };
}

beforeEach(() => {
  document.head.replaceChildren();
  document.body.replaceChildren();
  for (const { name } of [...root.attributes]) root.removeAttribute(name);
  localStorage.clear();
  sessionStorage.clear();
  setFollowingOrder('recent');
  setXPage('old');
  history.replaceState(null, '', '/');
});

afterEach(() => {
  setXPage('old');
  document.head.replaceChildren();
  document.body.replaceChildren();
  for (const { name } of [...root.attributes]) root.removeAttribute(name);
  localStorage.clear();
  sessionStorage.clear();
  history.replaceState(null, '', '/');
});

describe('feature support on X’s new client', () => {
  it('supports open, sort and hideForYou on the new client and passes followingRecent to page()', () => {
    expect(supports(following, 'new')).toBe(true);
    for (const option of ['open', 'sort', 'hideForYou']) {
      expect(supports(following, 'new', option), option).toBe(true);
    }

    const resolved = resolve(
      { features: { following: { opts: { open: true, sort: 'recent', hideForYou: true } } } },
      features,
    );
    const onNew = settingsOn(resolved, features, 'new');
    expect(onNew.features.following).toEqual({
      on: true,
      options: { open: true, sort: 'recent', hideForYou: true },
    });
    expect(following.page?.(onNew.features.following?.options as never)).toEqual({
      followingRecent: true,
    });
    expect(present(onNew, features).classes).toContain('eleven-following--hide-for-you');
  });
});

describe('open Home on Following (new client)', () => {
  beforeEach(() => setXPage('new'));

  it('clicks Following once when Home opens on For you, without writing X’s localStorage', async () => {
    const { list, tabs } = newClientTabs('for-you');
    const clicks = vi.fn();
    tabs.get('following')?.addEventListener('click', clicks);
    document.body.append(list);

    const handle = startFeature({ open: true, sort: 'popular', hideForYou: false }, '/home');
    await tick();

    expect(clicks).toHaveBeenCalledTimes(1);
    expect(localStorage.length).toBe(0);
    handle.stop();
  });

  it('waits until both tabs mount, then clicks Following once', async () => {
    const handle = startFeature({ open: true, sort: 'popular', hideForYou: false }, '/home');
    const clicks = vi.fn();
    const list = h('div', { role: 'tablist' });
    const forYou = h('button', {
      role: 'tab',
      'data-pinned-timeline': 'for-you',
      'aria-selected': 'true',
    });
    const followingTab = h('button', {
      role: 'tab',
      'data-pinned-timeline': 'following',
      'aria-selected': 'false',
    });
    followingTab.addEventListener('click', clicks);

    document.body.append(list);
    list.append(forYou);
    await tick();
    expect(clicks).not.toHaveBeenCalled();

    list.append(followingTab);
    await tick();
    expect(clicks).toHaveBeenCalledTimes(1);
    handle.stop();
  });

  it('does nothing when Home opens on Following or on a pinned list', async () => {
    for (const selected of ['following', '12345']) {
      document.body.replaceChildren();
      const { list, tabs } = newClientTabs(selected, ['12345']);
      const clicks = vi.fn();
      tabs.get('following')?.addEventListener('click', clicks);
      document.body.append(list);

      const handle = startFeature({ open: true, sort: 'popular', hideForYou: false }, '/home');
      await tick();
      expect(clicks, selected).not.toHaveBeenCalled();
      handle.stop();
    }
  });

  it('never fights the reader who picks For you by hand, and switches again on the next visit to Home', async () => {
    const { list, tabs } = newClientTabs('for-you');
    const clicks = vi.fn(() => {
      tabs.get('for-you')?.setAttribute('aria-selected', 'false');
      tabs.get('following')?.setAttribute('aria-selected', 'true');
    });
    tabs.get('following')?.addEventListener('click', clicks);
    document.body.append(list);

    const handle = startFeature({ open: true, sort: 'popular', hideForYou: false }, '/home');
    await tick();
    expect(clicks).toHaveBeenCalledTimes(1);

    // Reader picks For you by hand; even a DOM re-mount on Home must not override it.
    tabs.get('for-you')?.setAttribute('aria-selected', 'true');
    tabs.get('following')?.setAttribute('aria-selected', 'false');
    list.append(
      h('button', { role: 'tab', 'data-pinned-timeline': '999', 'aria-selected': 'false' }),
    );
    await tick();
    expect(clicks).toHaveBeenCalledTimes(1);

    // Navigating away and back to Home is a new arrival.
    handle.navigate('/explore');
    document.body.replaceChildren();
    await tick();

    const again = newClientTabs('for-you');
    const secondClicks = vi.fn();
    again.tabs.get('following')?.addEventListener('click', secondClicks);
    handle.navigate('/home');
    document.body.append(again.list);
    await tick();
    expect(secondClicks).toHaveBeenCalledTimes(1);

    handle.stop();
  });

  it('cancels waiting when the reader leaves Home before tabs mount', async () => {
    const handle = startFeature({ open: true, sort: 'popular', hideForYou: false }, '/home');
    handle.navigate('/notifications');
    const { list, tabs } = newClientTabs('for-you');
    const clicks = vi.fn();
    tabs.get('following')?.addEventListener('click', clicks);
    document.body.append(list);
    await tick();

    expect(clicks).not.toHaveBeenCalled();
    handle.stop();
  });

  it('presses nothing when open is off', async () => {
    const { list, tabs } = newClientTabs('for-you');
    const clicks = vi.fn();
    tabs.get('following')?.addEventListener('click', clicks);
    document.body.append(list);

    const handle = startFeature({ open: false, sort: 'recent', hideForYou: true }, '/home');
    await tick();
    expect(clicks).not.toHaveBeenCalled();
    handle.stop();
  });

  it('does not re-select Following when restarted on the same Home arrival after the reader chose For you', async () => {
    const { list, tabs } = newClientTabs('for-you');
    const clicks = vi.fn(() => {
      tabs.get('for-you')?.setAttribute('aria-selected', 'false');
      tabs.get('following')?.setAttribute('aria-selected', 'true');
    });
    tabs.get('following')?.addEventListener('click', clicks);
    document.body.append(list);

    const first = startFeature({ open: true, sort: 'popular', hideForYou: false }, '/home');
    const arrivalRoute = first.route;
    await tick();
    expect(clicks).toHaveBeenCalledTimes(1);

    // Reader chooses For you by hand, then changes Following order (engine restarts the feature
    // with the same Route object).
    tabs.get('for-you')?.setAttribute('aria-selected', 'true');
    tabs.get('following')?.setAttribute('aria-selected', 'false');
    first.stop();

    const restarted = startFeature(
      { open: true, sort: 'recent', hideForYou: false },
      '/home',
      arrivalRoute,
    );
    await tick();
    expect(clicks).toHaveBeenCalledTimes(1);

    // Leaving Home and returning is a new arrival and switches once again.
    restarted.navigate('/explore');
    restarted.navigate('/home');
    await tick();
    expect(clicks).toHaveBeenCalledTimes(2);
    restarted.stop();
  });

  it('requires both tabs in the same tablist, skips links and aria-disabled, and waits until a tab is selected', async () => {
    // Tabs in two different tablists must not be paired.
    const listA = h(
      'div',
      { role: 'tablist' },
      h('button', { role: 'tab', 'data-pinned-timeline': 'for-you', 'aria-selected': 'true' }),
    );
    const separateFollowing = h('button', {
      role: 'tab',
      'data-pinned-timeline': 'following',
      'aria-selected': 'false',
    });
    const separateClicks = vi.fn();
    separateFollowing.addEventListener('click', separateClicks);
    const listB = h('div', { role: 'tablist' }, separateFollowing);
    document.body.append(listA, listB);

    const handle = startFeature({ open: true, sort: 'popular', hideForYou: false }, '/home');
    await tick();
    expect(separateClicks).not.toHaveBeenCalled();

    // Link tab or aria-disabled="true" tab in one tablist must not be clicked.
    const linkFollowing = h('a', {
      href: '/home',
      role: 'tab',
      'data-pinned-timeline': 'following',
      'aria-selected': 'false',
    });
    const linkClicks = vi.fn();
    linkFollowing.addEventListener('click', linkClicks);
    document.body.replaceChildren(
      h(
        'div',
        { role: 'tablist' },
        h('button', { role: 'tab', 'data-pinned-timeline': 'for-you', 'aria-selected': 'true' }),
        linkFollowing,
      ),
    );
    await tick();
    expect(linkClicks).not.toHaveBeenCalled();

    // Unsettled tablist (no aria-selected="true" yet) and disabled Following must not burn the attempt.
    const forYou = h('button', {
      role: 'tab',
      'data-pinned-timeline': 'for-you',
      'aria-selected': 'false',
    });
    const followingTab = h('button', {
      role: 'tab',
      'data-pinned-timeline': 'following',
      'aria-selected': 'false',
      'aria-disabled': 'true',
    });
    const realClicks = vi.fn();
    followingTab.addEventListener('click', realClicks);
    document.body.replaceChildren(h('div', { role: 'tablist' }, forYou, followingTab));
    await tick();
    expect(realClicks).not.toHaveBeenCalled();

    // Once For you is selected, Following is still disabled so it still waits.
    forYou.setAttribute('aria-selected', 'true');
    await tick();
    expect(realClicks).not.toHaveBeenCalled();

    // Once Following is usable, the single switch happens.
    followingTab.removeAttribute('aria-disabled');
    await tick();
    expect(realClicks).toHaveBeenCalledTimes(1);
    handle.stop();
  });

  it('consumes the arrival when Home opens on a pinned list, so picking For you later is not hijacked', async () => {
    const { list, tabs } = newClientTabs('12345', ['12345']);
    const clicks = vi.fn();
    tabs.get('following')?.addEventListener('click', clicks);
    document.body.append(list);

    const handle = startFeature({ open: true, sort: 'popular', hideForYou: false }, '/home');
    await tick();
    expect(clicks).not.toHaveBeenCalled();

    // Reader later clicks For you by hand while still on Home.
    tabs.get('12345')?.setAttribute('aria-selected', 'false');
    tabs.get('for-you')?.setAttribute('aria-selected', 'true');
    await tick();
    expect(clicks).not.toHaveBeenCalled();
    handle.stop();
  });
});

describe('open Home on Following (old client)', () => {
  it('switches from For you to Following once per arrival and ignores link tabs from other pages', async () => {
    const profileTabs = oldClientTabs(0, true);
    const staleClicks = vi.fn();
    profileTabs.tabs[1]?.addEventListener('click', staleClicks);
    document.body.append(profileTabs.col);

    const handle = startFeature({ open: true, sort: 'popular', hideForYou: false }, '/home');
    await tick();
    expect(staleClicks).not.toHaveBeenCalled();

    document.body.replaceChildren();
    const home = oldClientTabs(0, false);
    const homeClicks = vi.fn();
    home.tabs[1]?.addEventListener('click', homeClicks);
    document.body.append(home.col);
    await tick();
    expect(homeClicks).toHaveBeenCalledTimes(1);
    handle.stop();
  });

  it('does not re-select Following when restarted on the same Home arrival after the reader chose For you', async () => {
    const home = oldClientTabs(0, false);
    const clicks = vi.fn(() => {
      home.tabs[0]?.setAttribute('aria-selected', 'false');
      home.tabs[1]?.setAttribute('aria-selected', 'true');
    });
    home.tabs[1]?.addEventListener('click', clicks);
    document.body.append(home.col);

    const first = startFeature({ open: true, sort: 'popular', hideForYou: false }, '/home');
    const arrivalRoute = first.route;
    await tick();
    expect(clicks).toHaveBeenCalledTimes(1);

    home.tabs[0]?.setAttribute('aria-selected', 'true');
    home.tabs[1]?.setAttribute('aria-selected', 'false');
    first.stop();

    const restarted = startFeature(
      { open: true, sort: 'recent', hideForYou: false },
      '/home',
      arrivalRoute,
    );
    await tick();
    expect(clicks).toHaveBeenCalledTimes(1);

    restarted.navigate('/explore');
    restarted.navigate('/home');
    await tick();
    expect(clicks).toHaveBeenCalledTimes(2);
    restarted.stop();
  });
});

describe('hide the For you tab CSS', () => {
  let rules: CSSStyleRule[] = [];

  beforeEach(() => {
    const style = document.createElement('style');
    style.textContent = css;
    document.head.append(style);
    rules = [...(style.sheet?.cssRules ?? [])].filter(
      (rule): rule is CSSStyleRule =>
        rule.type === 1 &&
        (rule as CSSStyleRule).selectorText.includes('eleven-following--hide-for-you'),
    );
    expect(rules.length).toBeGreaterThanOrEqual(2);
    for (const rule of rules) {
      expect(rule.style.getPropertyValue('display')).toBe('none');
      expect(rule.style.getPropertyPriority('display')).toBe('important');
    }
  });

  const isHidden = (el: Element) => rules.some((rule) => el.matches(rule.selectorText));

  it('hides only the For you tab when tabs are direct children of tablist on the new client', () => {
    root.dataset.elevenClient = 'new';
    root.dataset.elevenRoute = 'home';
    root.classList.add('eleven', 'eleven-following', 'eleven-following--hide-for-you');

    const { list, tabs } = newClientTabs('following', ['12345']);
    document.body.append(list);

    expect(isHidden(list)).toBe(false);
    expect(isHidden(tabs.get('for-you') as Element)).toBe(true);
    expect(isHidden(tabs.get('following') as Element)).toBe(false);
    expect(isHidden(tabs.get('12345') as Element)).toBe(false);
  });

  it('hides For you’s wrapper when each tab sits in its own wrapper div, leaving Following and pinned lists alone', () => {
    root.dataset.elevenClient = 'new';
    root.dataset.elevenRoute = 'home';
    root.classList.add('eleven', 'eleven-following', 'eleven-following--hide-for-you');

    const forYouWrap = h(
      'div',
      {},
      h('button', { role: 'tab', 'data-pinned-timeline': 'for-you', 'aria-selected': 'false' }),
    );
    const followingWrap = h(
      'div',
      {},
      h('button', { role: 'tab', 'data-pinned-timeline': 'following', 'aria-selected': 'true' }),
    );
    const pinnedWrap = h(
      'div',
      {},
      h('button', { role: 'tab', 'data-pinned-timeline': '999', 'aria-selected': 'false' }),
    );
    document.body.append(h('div', { role: 'tablist' }, forYouWrap, followingWrap, pinnedWrap));

    expect(isHidden(forYouWrap)).toBe(true);
    expect(isHidden(followingWrap)).toBe(false);
    expect(isHidden(pinnedWrap)).toBe(false);
  });

  it('never hides a shared inner container holding multiple tabs', () => {
    root.dataset.elevenClient = 'new';
    root.dataset.elevenRoute = 'home';
    root.classList.add('eleven', 'eleven-following', 'eleven-following--hide-for-you');

    const forYou = h('button', { role: 'tab', 'data-pinned-timeline': 'for-you' });
    const followingTab = h('button', { role: 'tab', 'data-pinned-timeline': 'following' });
    const shared = h('div', { class: 'inner' }, forYou, followingTab);
    document.body.append(h('div', { role: 'tablist' }, shared));

    expect(isHidden(shared)).toBe(false);
    expect(isHidden(forYou)).toBe(true);
    expect(isHidden(followingTab)).toBe(false);
  });

  it('is gated by route, client, and option class', () => {
    const { list, tabs } = newClientTabs('following');
    document.body.append(list);
    const forYou = tabs.get('for-you') as Element;

    // Wrong route.
    root.dataset.elevenClient = 'new';
    root.dataset.elevenRoute = 'profile';
    root.classList.add('eleven', 'eleven-following', 'eleven-following--hide-for-you');
    expect(isHidden(forYou)).toBe(false);

    // Old client (no data-eleven-client="new").
    delete root.dataset.elevenClient;
    root.dataset.elevenRoute = 'home';
    expect(isHidden(forYou)).toBe(false);

    // Option off on new client.
    root.dataset.elevenClient = 'new';
    root.classList.remove('eleven-following--hide-for-you');
    expect(isHidden(forYou)).toBe(false);
  });

  it('keeps the old-client hiding rule working as before', () => {
    root.dataset.elevenRoute = 'home';
    root.classList.add('eleven', 'eleven-following', 'eleven-following--hide-for-you');

    const { col, tabs } = oldClientTabs(1, false);
    document.body.append(col);

    expect(isHidden(tabs[0]?.parentElement as Element)).toBe(true);
    expect(isHidden(tabs[1]?.parentElement as Element)).toBe(false);
  });
});

describe('Following sort menu on X’s old client', () => {
  const checkSvg = () =>
    svg(
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path d="M5 12l5 5L20 7"/></svg>',
    );

  function mountOldHomeWithSortMenu(
    opts: {
      selectedIndex?: number;
      expanded?: boolean;
      hasPopup?: boolean;
      asLinks?: boolean;
      checkedRow?: 0 | 1 | 'none' | 'both';
      rowCount?: number;
      insideLayers?: boolean;
      heading?: boolean;
      wrapperTestId?: string;
      menuTestId?: string;
      dropdownTestId?: string;
      rowTestIds?: (string | undefined)[];
    } = {},
  ) {
    const {
      selectedIndex = 1,
      expanded = true,
      hasPopup = true,
      asLinks = false,
      checkedRow = 0,
      rowCount = 2,
      insideLayers = true,
      heading = true,
      wrapperTestId = undefined,
      menuTestId = undefined,
      dropdownTestId = 'Dropdown',
      rowTestIds = [],
    } = opts;
    const { col, tabs } = oldClientTabs(selectedIndex, asLinks);
    const followingTab = tabs[1];
    if (followingTab && hasPopup) {
      followingTab.setAttribute('aria-haspopup', 'menu');
      followingTab.setAttribute('aria-expanded', String(expanded));
      followingTab.append(checkSvg());
    }
    const rows = Array.from({ length: rowCount }, (_, i) => {
      const label = h('span', {}, `Row ${i}`);
      const hasCheck = checkedRow === 'both' || checkedRow === i;
      return h(
        'div',
        { role: 'menuitem', tabindex: '0', 'data-testid': rowTestIds[i] },
        label,
        hasCheck ? checkSvg() : false,
      );
    });
    // Live shape on X's old client: `#layers` > wrapper > `[role="menu"]` (inline position style,
    // no test id) > a non-menuitem heading and a `[data-testid="Dropdown"]` holding the two rows.
    const dropdown = h('div', { 'data-testid': dropdownTestId }, ...rows);
    const menu = h(
      'div',
      { role: 'menu', style: 'top: 53px; right: 16px;', 'data-testid': menuTestId },
      heading ? h('div', {}, h('span', {}, 'Sort posts by')) : false,
      dropdown,
    );
    const wrappedMenu = h('div', { 'data-testid': wrapperTestId }, menu);
    const layers = h('div', { id: 'layers' }, insideLayers ? wrappedMenu : false);
    document.body.append(col, layers);
    if (!insideLayers) document.body.append(wrappedMenu);
    return { col, tabs, followingTab, layers, menu, rows };
  }

  function startSortWatcher(initialPath = '/home', reload = vi.fn()) {
    history.replaceState(null, '', initialPath);
    const controller = new AbortController();
    const routeListeners = new Set<(route: Route) => void>();
    let current = parseRoute(initialPath);
    const trusted = new WeakSet<Event>();
    const cleanup = watchSortMenu(
      {
        signal: controller.signal,
        watch: (selector, cb) => watch(selector, cb, controller.signal),
        onRoute: (cb) => {
          routeListeners.add(cb);
          cb(current);
        },
      },
      { isTrusted: (event) => trusted.has(event), reload },
    );
    return {
      reload,
      trust<T extends Event>(event: T): T {
        trusted.add(event);
        return event;
      },
      navigate(path: string) {
        history.replaceState(null, '', path);
        current = parseRoute(path);
        for (const cb of routeListeners) cb(current);
      },
      stop() {
        controller.abort();
        cleanup();
      },
    };
  }

  const toastStatus = () =>
    document.getElementById('eleven-toast-host')?.shadowRoot?.querySelector('[role="status"]');
  const toastText = () => toastStatus()?.textContent;
  const toastButton = () => toastStatus()?.querySelector<HTMLButtonElement>('button');

  it('matches only the expanded Following sort menu under #layers with two rows and one check', () => {
    history.replaceState(null, '', '/home');

    // Valid menu with check on first row (Popular).
    const valid = mountOldHomeWithSortMenu({ checkedRow: 0 });
    expect(matchSortMenu(valid.menu)).toEqual({
      menu: valid.menu,
      popular: valid.rows[0],
      recent: valid.rows[1],
      checked: 'popular',
    });

    // Valid menu with check on second row (Recent).
    document.body.replaceChildren();
    const validRecent = mountOldHomeWithSortMenu({ checkedRow: 1 });
    expect(matchSortMenu(validRecent.menu)?.checked).toBe('recent');

    // Rejected shapes and states.
    const invalidCases: Parameters<typeof mountOldHomeWithSortMenu>[0][] = [
      { expanded: false },
      { hasPopup: false },
      { selectedIndex: 0 },
      { asLinks: true },
      { insideLayers: false },
      { rowCount: 1, checkedRow: 0 },
      { rowCount: 3, checkedRow: 0 },
      { checkedRow: 'none' },
      { checkedRow: 'both' }, // Like X's Repost/Quote menu: two rows with an icon SVG in each.
      { menuTestId: 'SomeMenu' },
      { wrapperTestId: 'LayerWrap' }, // Like a post's menu with a test id on an ancestor in #layers.
      { rowTestIds: ['row-0', undefined] },
      { rowTestIds: [undefined, 'row-1'] },
    ];
    for (const opts of invalidCases) {
      document.body.replaceChildren();
      const { menu } = mountOldHomeWithSortMenu(opts);
      expect(matchSortMenu(menu), JSON.stringify(opts)).toBeUndefined();
    }

    // Rejected off Home and on X's new client.
    document.body.replaceChildren();
    const offHome = mountOldHomeWithSortMenu({ checkedRow: 0 });
    history.replaceState(null, '', '/notifications');
    expect(matchSortMenu(offHome.menu)).toBeUndefined();

    history.replaceState(null, '', '/home');
    setXPage('new');
    expect(matchSortMenu(offHome.menu)).toBeUndefined();
  });

  it('tags the open menu when sort is Recent and X checks Popular, and leaves X’s check alone when already on Recent', async () => {
    const handle = startFeature({ open: false, sort: 'recent', hideForYou: false }, '/home');
    const { followingTab, menu, rows } = mountOldHomeWithSortMenu({
      checkedRow: 0,
      expanded: false,
    });
    await tick();

    // Not expanded yet: nothing tagged.
    expect(menu.getAttribute('data-eleven-following-sort')).toBeNull();

    // Tab expands after menu mounts: observer tags the menu and both rows.
    followingTab?.setAttribute('aria-expanded', 'true');
    await tick();
    expect(menu.getAttribute('data-eleven-following-sort')).toBe('recent');
    expect(rows[0]?.getAttribute('data-eleven-sort-check')).toBe('hide');
    expect(rows[1]?.getAttribute('data-eleven-sort-check')).toBe('show');

    // When X moves its own check to the second row (Recent), Eleven removes its tags.
    const movedSvg = rows[0]?.querySelector('svg');
    if (movedSvg) rows[1]?.append(movedSvg);
    await tick();
    expect(menu.getAttribute('data-eleven-following-sort')).toBeNull();
    expect(rows[0]?.getAttribute('data-eleven-sort-check')).toBeNull();
    expect(rows[1]?.getAttribute('data-eleven-sort-check')).toBeNull();

    handle.stop();
  });

  it('does not tag the menu when Popular override is active, and cleans up tags on stop', async () => {
    sessionStorage.setItem(FOLLOWING_POPULAR_KEY, '1');
    const first = startFeature({ open: false, sort: 'recent', hideForYou: false }, '/home');
    const { menu } = mountOldHomeWithSortMenu({ checkedRow: 0 });
    await tick();
    expect(menu.getAttribute('data-eleven-following-sort')).toBeNull();
    first.stop();

    sessionStorage.clear();
    const second = startFeature({ open: false, sort: 'recent', hideForYou: false }, '/home');
    await tick();
    expect(menu.getAttribute('data-eleven-following-sort')).toBe('recent');
    second.stop();
    expect(menu.getAttribute('data-eleven-following-sort')).toBeNull();
    expect(menu.querySelector('[data-eleven-sort-check]')).toBeNull();
  });

  it('ignores untrusted clicks and keydowns on the sort menu', async () => {
    const overrides: boolean[] = [];
    const sub = new AbortController();
    receive<boolean>(events.followingOverride, (v) => overrides.push(v), sub.signal);

    const handle = startFeature({ open: false, sort: 'recent', hideForYou: false }, '/home');
    const { menu, rows } = mountOldHomeWithSortMenu({ checkedRow: 0 });
    await tick();

    rows[0]?.click();
    rows[0]?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    rows[0]?.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true }));

    expect(sessionStorage.getItem(FOLLOWING_POPULAR_KEY)).toBeNull();
    expect(overrides).toEqual([]);
    expect(menu.getAttribute('data-eleven-following-sort')).toBe('recent');

    handle.stop();
    sub.abort();
  });

  it('remembers a trusted Popular pick in sessionStorage, notifies hooks, untags the menu, and forgets it on Recent', async () => {
    const overrides: boolean[] = [];
    const sub = new AbortController();
    receive<boolean>(events.followingOverride, (v) => overrides.push(v), sub.signal);

    const watcher = startSortWatcher('/home');
    const { menu, rows } = mountOldHomeWithSortMenu({ checkedRow: 0 });
    await tick();
    expect(menu.getAttribute('data-eleven-following-sort')).toBe('recent');

    // Trusted click on row 1 (Popular): saved in sessionStorage, page notified, menu untagged.
    rows[0]?.dispatchEvent(watcher.trust(new MouseEvent('click', { bubbles: true, button: 0 })));
    expect(sessionStorage.getItem(FOLLOWING_POPULAR_KEY)).toBe('1');
    expect(overrides).toEqual([true]);
    expect(menu.getAttribute('data-eleven-following-sort')).toBeNull();

    // Trusted Enter on row 2 (Recent): forgotten, page notified, menu re-tagged while X checks row 1.
    rows[1]?.dispatchEvent(
      watcher.trust(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })),
    );
    expect(sessionStorage.getItem(FOLLOWING_POPULAR_KEY)).toBeNull();
    expect(overrides).toEqual([true, false]);
    expect(menu.getAttribute('data-eleven-following-sort')).toBe('recent');

    // Trusted Space on row 1 (Popular) activates on keydown, as X's rows do: by keyup X has
    // closed the menu and the key's target is no longer a row.
    rows[0]?.dispatchEvent(
      watcher.trust(new KeyboardEvent('keydown', { key: ' ', bubbles: true })),
    );
    expect(sessionStorage.getItem(FOLLOWING_POPULAR_KEY)).toBe('1');
    expect(overrides).toEqual([true, false, true]);

    // The keyup that follows is nothing more: on row 2 it doesn't forget the pick.
    rows[1]?.dispatchEvent(watcher.trust(new KeyboardEvent('keyup', { key: ' ', bubbles: true })));
    expect(sessionStorage.getItem(FOLLOWING_POPULAR_KEY)).toBe('1');
    expect(overrides).toEqual([true, false, true]);

    watcher.stop();
    sub.abort();
  });

  it('rejects ambiguous multiple open menus and unrelated menus while Following is expanded', async () => {
    const overrides: boolean[] = [];
    const sub = new AbortController();
    receive<boolean>(events.followingOverride, (v) => overrides.push(v), sub.signal);

    const watcher = startSortWatcher('/home');
    const { layers, menu: first, rows: firstRows } = mountOldHomeWithSortMenu({ checkedRow: 0 });
    await tick();
    expect(first.getAttribute('data-eleven-following-sort')).toBe('recent');

    // A second matching two-row menu opens under #layers: ambiguous -> neither tagged, neither picks.
    const secondRow0 = h(
      'div',
      { role: 'menuitem', tabindex: '0' },
      h('span', {}, 'A'),
      checkSvg(),
    );
    const secondRow1 = h('div', { role: 'menuitem', tabindex: '0' }, h('span', {}, 'B'));
    const second = h(
      'div',
      { role: 'menu', style: 'top: 100px; right: 16px;' },
      h('div', { 'data-testid': 'Dropdown' }, secondRow0, secondRow1),
    );
    layers.append(second);
    await tick();

    expect(first.getAttribute('data-eleven-following-sort')).toBeNull();
    expect(second.getAttribute('data-eleven-following-sort')).toBeNull();
    expect(matchSortMenu(first)).toBeUndefined();
    expect(matchSortMenu(second)).toBeUndefined();

    firstRows[0]?.dispatchEvent(
      watcher.trust(new MouseEvent('click', { bubbles: true, button: 0 })),
    );
    secondRow0.dispatchEvent(watcher.trust(new MouseEvent('click', { bubbles: true, button: 0 })));
    expect(sessionStorage.getItem(FOLLOWING_POPULAR_KEY)).toBeNull();
    expect(overrides).toEqual([]);

    // Once the unrelated menu is X's Repost/Quote menu (an icon SVG in both rows) or carries a
    // data-testid on its ancestor in #layers, the real sort menu matches again, and clicking the
    // unrelated menu still does nothing.
    secondRow1.append(checkSvg());
    await tick();
    expect(first.getAttribute('data-eleven-following-sort')).toBe('recent');
    secondRow0.dispatchEvent(watcher.trust(new MouseEvent('click', { bubbles: true, button: 0 })));
    expect(sessionStorage.getItem(FOLLOWING_POPULAR_KEY)).toBeNull();
    expect(overrides).toEqual([]);

    // Ancestor inside #layers with a data-testid (e.g. a post menu wrapper) also does not interfere.
    secondRow1.querySelector('svg')?.remove();
    const postMenuWrap = h('div', { 'data-testid': 'PostMenuLayer' }, second);
    layers.append(postMenuWrap);
    await tick();
    expect(first.getAttribute('data-eleven-following-sort')).toBe('recent');
    secondRow0.dispatchEvent(watcher.trust(new MouseEvent('click', { bubbles: true, button: 0 })));
    expect(sessionStorage.getItem(FOLLOWING_POPULAR_KEY)).toBeNull();
    expect(overrides).toEqual([]);

    watcher.stop();
    sub.abort();
  });

  it('rejects modified, cancelled, and disabled menu activations', async () => {
    const overrides: boolean[] = [];
    const sub = new AbortController();
    receive<boolean>(events.followingOverride, (v) => overrides.push(v), sub.signal);

    const watcher = startSortWatcher('/home');
    const { rows } = mountOldHomeWithSortMenu({ checkedRow: 0 });
    await tick();
    const row0 = rows[0] as HTMLElement;

    // Modified clicks and non-primary clicks.
    for (const init of [
      { shiftKey: true },
      { ctrlKey: true },
      { altKey: true },
      { metaKey: true },
      { button: 1 },
    ]) {
      row0.dispatchEvent(watcher.trust(new MouseEvent('click', { bubbles: true, ...init })));
    }
    // Modified Enter (including Shift+Enter), repeat Enter, and modified or repeated Space.
    for (const init of [
      { shiftKey: true },
      { ctrlKey: true },
      { altKey: true },
      { metaKey: true },
      { repeat: true },
    ]) {
      row0.dispatchEvent(
        watcher.trust(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, ...init })),
      );
    }
    for (const init of [{ shiftKey: true }, { repeat: true }]) {
      row0.dispatchEvent(
        watcher.trust(new KeyboardEvent('keydown', { key: ' ', bubbles: true, ...init })),
      );
    }
    // Already cancelled events (defaultPrevented).
    const cancelledClick = watcher.trust(
      new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 }),
    );
    cancelledClick.preventDefault();
    row0.dispatchEvent(cancelledClick);

    const cancelledEnter = watcher.trust(
      new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }),
    );
    cancelledEnter.preventDefault();
    row0.dispatchEvent(cancelledEnter);

    // Disabled rows: disabled attribute, aria-disabled="true", inert ancestor.
    row0.setAttribute('disabled', '');
    row0.dispatchEvent(watcher.trust(new MouseEvent('click', { bubbles: true, button: 0 })));
    row0.removeAttribute('disabled');

    row0.setAttribute('aria-disabled', 'true');
    row0.dispatchEvent(watcher.trust(new MouseEvent('click', { bubbles: true, button: 0 })));
    row0.removeAttribute('aria-disabled');

    row0.parentElement?.setAttribute('inert', '');
    row0.dispatchEvent(watcher.trust(new MouseEvent('click', { bubbles: true, button: 0 })));
    row0.parentElement?.removeAttribute('inert');

    expect(sessionStorage.getItem(FOLLOWING_POPULAR_KEY)).toBeNull();
    expect(overrides).toEqual([]);

    watcher.stop();
    sub.abort();
  });

  it('clears tags directly on a detached menu when replaced or stopped', async () => {
    const watcher = startSortWatcher('/home');
    const { layers, menu, rows } = mountOldHomeWithSortMenu({ checkedRow: 0 });
    await tick();
    expect(menu.getAttribute('data-eleven-following-sort')).toBe('recent');
    expect(rows[0]?.getAttribute('data-eleven-sort-check')).toBe('hide');
    expect(rows[1]?.getAttribute('data-eleven-sort-check')).toBe('show');

    // Detach the menu before stopping: cleanup must still strip tags on the detached nodes.
    menu.remove();
    expect(menu.isConnected).toBe(false);
    watcher.stop();
    expect(menu.getAttribute('data-eleven-following-sort')).toBeNull();
    expect(rows[0]?.getAttribute('data-eleven-sort-check')).toBeNull();
    expect(rows[1]?.getAttribute('data-eleven-sort-check')).toBeNull();

    // Also verify replacement clears tags on an earlier detached menu.
    const watcher2 = startSortWatcher('/home');
    layers.append(menu);
    await tick();
    expect(menu.getAttribute('data-eleven-following-sort')).toBe('recent');
    menu.remove();

    const freshRow0 = h('div', { role: 'menuitem', tabindex: '0' }, h('span', {}, 'P'), checkSvg());
    const freshRow1 = h('div', { role: 'menuitem', tabindex: '0' }, h('span', {}, 'R'));
    const freshMenu = h(
      'div',
      { role: 'menu', style: 'top: 53px; right: 16px;' },
      h('div', {}, h('span', {}, 'Sort posts by')),
      h('div', { 'data-testid': 'Dropdown' }, freshRow0, freshRow1),
    );
    layers.append(freshMenu);
    await tick();

    expect(menu.getAttribute('data-eleven-following-sort')).toBeNull();
    expect(rows[0]?.getAttribute('data-eleven-sort-check')).toBeNull();
    expect(rows[1]?.getAttribute('data-eleven-sort-check')).toBeNull();
    expect(freshMenu.getAttribute('data-eleven-following-sort')).toBe('recent');

    watcher2.stop();
  });

  it('shows a Reload toast immediately when hooks report a reload is needed, and none otherwise', () => {
    document.body.style.backgroundColor = 'rgb(255, 255, 255)';
    const sub = new AbortController();
    try {
      const reload = vi.fn();
      const watcher = startSortWatcher('/home', reload);
      const { rows } = mountOldHomeWithSortMenu({ checkedRow: 0 });

      // Without followingReloadNeeded, picking Popular shows no toast.
      rows[0]?.dispatchEvent(watcher.trust(new MouseEvent('click', { bubbles: true, button: 0 })));
      expect(toastStatus()).toBeUndefined();

      // When hooks answer followingOverride(true) with followingReloadNeeded, toast shows at once.
      rows[1]?.dispatchEvent(watcher.trust(new MouseEvent('click', { bubbles: true, button: 0 })));
      receive<boolean>(
        events.followingOverride,
        (active) => {
          if (active) send(events.followingReloadNeeded);
        },
        sub.signal,
      );
      rows[0]?.dispatchEvent(watcher.trust(new MouseEvent('click', { bubbles: true, button: 0 })));
      expect(toastText()).toContain('Following switches to Popular when X next loads it.');
      const button = toastButton();
      expect(button?.textContent).toBe('Reload');
      expect(button?.type).toBe('button');

      // Pressing Reload invokes the callback and removes the toast immediately.
      button?.click();
      expect(reload).toHaveBeenCalledTimes(1);
      expect(toastStatus()).toBeUndefined();

      watcher.stop();
    } finally {
      sub.abort();
      document.body.style.backgroundColor = '';
    }
  });

  it('toast supports an optional action button with an 8s lifetime while keeping plain toast unchanged', () => {
    vi.useFakeTimers();
    document.body.style.backgroundColor = 'rgb(255, 255, 255)';
    try {
      // Plain toast: no button, starts leaving after 3000ms for short text.
      toast('Copied');
      expect(toastText()).toBe('Copied');
      expect(toastButton()).toBeNull();
      vi.advanceTimersByTime(3250);
      expect(toastStatus()).toBeUndefined();

      // Action toast: stays up through 7999ms, leaves after 8000ms.
      const onClick = vi.fn();
      toast('Saved', { label: 'Undo', onClick });
      expect(toastButton()?.textContent).toBe('Undo');
      vi.advanceTimersByTime(7999);
      expect(toastStatus()?.classList.contains('leaving')).toBe(false);
      vi.advanceTimersByTime(1);
      expect(toastStatus()?.classList.contains('leaving')).toBe(true);
      vi.advanceTimersByTime(200);
      expect(toastStatus()).toBeUndefined();
      expect(onClick).not.toHaveBeenCalled();

      // Dismiss handle closes only its own toast; a superseded toast's dismiss and retained button
      // are both no-ops and never cancel the replacement toast's timer.
      const firstAction = vi.fn();
      const dismissFirst = toast('First', { label: 'Action', onClick: firstAction });
      const retainedButton = toastButton();
      expect(retainedButton).not.toBeNull();

      const secondAction = vi.fn();
      const dismissSecond = toast('Second', { label: 'Keep', onClick: secondAction });
      dismissFirst();
      retainedButton?.click();
      expect(firstAction).not.toHaveBeenCalled();
      expect(toastText()).toContain('Second');

      // Replacement's own timer still runs normally.
      vi.advanceTimersByTime(7999);
      expect(toastStatus()?.classList.contains('leaving')).toBe(false);
      vi.advanceTimersByTime(201);
      expect(toastStatus()).toBeUndefined();
      dismissSecond();
    } finally {
      document.body.style.backgroundColor = '';
      vi.useRealTimers();
    }
  });

  it('dismisses an already-shown Reload toast when picking Recent, leaving Home, or stopping', () => {
    document.body.style.backgroundColor = 'rgb(255, 255, 255)';
    const sub = new AbortController();
    receive<boolean>(
      events.followingOverride,
      (active) => {
        if (active) send(events.followingReloadNeeded);
      },
      sub.signal,
    );
    try {
      const watcher = startSortWatcher('/home');
      const { rows } = mountOldHomeWithSortMenu({ checkedRow: 0 });

      // Show Reload toast, then pick Recent -> Reload toast disappears immediately.
      rows[0]?.dispatchEvent(watcher.trust(new MouseEvent('click', { bubbles: true, button: 0 })));
      expect(toastButton()?.textContent).toBe('Reload');
      rows[1]?.dispatchEvent(watcher.trust(new MouseEvent('click', { bubbles: true, button: 0 })));
      expect(toastStatus()).toBeUndefined();

      // Show Reload toast, then leave Home -> Reload toast disappears immediately.
      rows[0]?.dispatchEvent(watcher.trust(new MouseEvent('click', { bubbles: true, button: 0 })));
      expect(toastButton()?.textContent).toBe('Reload');
      watcher.navigate('/notifications');
      expect(toastStatus()).toBeUndefined();

      // Show Reload toast, then stop the feature -> Reload toast disappears immediately.
      watcher.navigate('/home');
      rows[0]?.dispatchEvent(watcher.trust(new MouseEvent('click', { bubbles: true, button: 0 })));
      expect(toastButton()?.textContent).toBe('Reload');
      watcher.stop();
      expect(toastStatus()).toBeUndefined();

      // If another feature replaced the Reload toast, stopping does not dismiss the newer toast.
      const watcher2 = startSortWatcher('/home');
      rows[0]?.dispatchEvent(watcher2.trust(new MouseEvent('click', { bubbles: true, button: 0 })));
      expect(toastButton()?.textContent).toBe('Reload');
      toast('Post copied as Markdown');
      watcher2.stop();
      expect(toastText()).toBe('Post copied as Markdown');
    } finally {
      sub.abort();
      document.body.style.backgroundColor = '';
    }
  });

  it('keeps the override across restarts while sort stays Recent, and drops it when sort becomes Popular', () => {
    sessionStorage.setItem(FOLLOWING_POPULAR_KEY, '1');
    const first = startFeature({ open: false, sort: 'recent', hideForYou: false }, '/home');
    first.stop();
    expect(sessionStorage.getItem(FOLLOWING_POPULAR_KEY)).toBe('1');

    // Restart with hideForYou toggled (sort still Recent): override preserved.
    const second = startFeature({ open: false, sort: 'recent', hideForYou: true }, '/home');
    expect(sessionStorage.getItem(FOLLOWING_POPULAR_KEY)).toBe('1');
    second.stop();

    // Restart with sort set to Popular: override cleared on old client.
    const third = startFeature({ open: true, sort: 'popular', hideForYou: false }, '/home');
    expect(sessionStorage.getItem(FOLLOWING_POPULAR_KEY)).toBeNull();
    third.stop();
  });

  it('gates the sort-menu check CSS on the old client and recent order, with all numbers in one block', () => {
    const style = document.createElement('style');
    style.textContent = css;
    document.head.append(style);
    const sortRules = [...(style.sheet?.cssRules ?? [])].filter(
      (rule): rule is CSSStyleRule =>
        rule.type === 1 &&
        (rule as CSSStyleRule).selectorText.includes('data-eleven-following-sort'),
    );
    expect(sortRules.length).toBe(4);
    expect(css).toContain('--eleven-sort-check-size:');
    expect(css).toContain('--eleven-sort-check-inset:');
    expect(css).toContain('--eleven-sort-check-color:');
    expect(css).toContain('--eleven-sort-check-icon:');

    const hideRule = sortRules.find((rule) =>
      rule.selectorText.includes('[data-eleven-sort-check="hide"]'),
    );
    expect(hideRule?.style.getPropertyValue('visibility')).toBe('hidden');
    expect(hideRule?.style.getPropertyPriority('visibility')).toBe('important');

    root.classList.add('eleven', 'eleven-following', 'eleven-following--sort-recent');
    const { menu, rows } = mountOldHomeWithSortMenu({ checkedRow: 0 });
    menu.setAttribute('data-eleven-following-sort', 'recent');
    rows[0]?.setAttribute('data-eleven-sort-check', 'hide');
    rows[1]?.setAttribute('data-eleven-sort-check', 'show');

    const row0Svg = rows[0]?.querySelector('svg') as Element;
    expect(hideRule && row0Svg.matches(hideRule.selectorText)).toBe(true);

    // Gated off on the new client and when sort-recent is absent.
    root.dataset.elevenClient = 'new';
    expect(hideRule && row0Svg.matches(hideRule.selectorText)).toBe(false);
    delete root.dataset.elevenClient;
    root.classList.remove('eleven-following--sort-recent');
    expect(hideRule && row0Svg.matches(hideRule.selectorText)).toBe(false);
  });
});

describe('first-request timing and followingOrder() on X’s new client', () => {
  const originals = {
    open: XMLHttpRequest.prototype.open,
    send: XMLHttpRequest.prototype.send,
    abort: XMLHttpRequest.prototype.abort,
    responseText: Object.getOwnPropertyDescriptor(XMLHttpRequest.prototype, 'responseText'),
    response: Object.getOwnPropertyDescriptor(XMLHttpRequest.prototype, 'response'),
    fetch: window.fetch,
    pushState: history.pushState,
    replaceState: history.replaceState,
  };
  const cleanups: (() => void)[] = [];

  function trackListeners() {
    for (const target of [document, window]) {
      const add = target.addEventListener;
      const spy = vi.spyOn(target, 'addEventListener').mockImplementation(((
        ...args: Parameters<typeof add>
      ) => {
        add.apply(target, args);
        cleanups.push(() => target.removeEventListener(args[0], args[1], args[2]));
      }) as typeof add);
      cleanups.push(() => spy.mockRestore());
    }
  }

  afterEach(() => {
    for (const fn of cleanups.splice(0)) fn();
    XMLHttpRequest.prototype.open = originals.open;
    XMLHttpRequest.prototype.send = originals.send;
    XMLHttpRequest.prototype.abort = originals.abort;
    if (originals.responseText) {
      Object.defineProperty(XMLHttpRequest.prototype, 'responseText', originals.responseText);
    }
    if (originals.response) {
      Object.defineProperty(XMLHttpRequest.prototype, 'response', originals.response);
    }
    window.fetch = originals.fetch;
    history.pushState = originals.pushState;
    history.replaceState = originals.replaceState;
    vi.resetModules();
  });

  it('rewrites the very first HomeLatestTimelineQuery from the new-client cache before events.config arrives, and updates followingOrder()', async () => {
    trackListeners();
    const fetchSpy = vi.fn<typeof fetch>(async () => new Response('{}', { status: 200 }));
    window.fetch = fetchSpy;
    localStorage.setItem(
      pageConfigKey('new'),
      JSON.stringify({ ...defaultPageConfig, followingRecent: true }),
    );

    vi.resetModules();
    const { installHooks } = await import('../src/page/hooks.ts');
    const { followingOrder, setFollowingOrder } = await import('../src/core/tweets.ts');
    const { receive } = await import('../src/core/bridge.ts');

    const controller = new AbortController();
    cleanups.push(() => controller.abort());
    receive<'recent' | 'popular'>(
      events.followingOrder,
      (order) => setFollowingOrder(order),
      controller.signal,
    );

    installHooks('new');
    expect(followingOrder()).toBeUndefined();

    // Very first request of the page, sent before any events.config from the content script.
    await window.fetch('https://api.x.com/graphql/qid/HomeLatestTimelineQuery', {
      method: 'POST',
      body: JSON.stringify({ variables: { count: 20, enableRanking: true }, queryId: 'qid' }),
    });

    const sent = JSON.parse(String(fetchSpy.mock.calls[0]?.[1]?.body));
    expect(sent.variables.enableRanking).toBe(false);
    expect(followingOrder()).toBe('recent');
  });

  it('does not read the old client’s cache on a cold new-client load, and reports popular until config arrives', async () => {
    trackListeners();
    const fetchSpy = vi.fn<typeof fetch>(async () => new Response('{}', { status: 200 }));
    window.fetch = fetchSpy;
    localStorage.setItem(
      PAGE_CONFIG_KEY,
      JSON.stringify({ ...defaultPageConfig, followingRecent: true }),
    );
    expect(cachedPageConfig('new').followingRecent).toBe(false);

    vi.resetModules();
    const { installHooks } = await import('../src/page/hooks.ts');
    const { followingOrder, setFollowingOrder } = await import('../src/core/tweets.ts');
    const { receive } = await import('../src/core/bridge.ts');

    const controller = new AbortController();
    cleanups.push(() => controller.abort());
    receive<'recent' | 'popular'>(
      events.followingOrder,
      (order) => setFollowingOrder(order),
      controller.signal,
    );

    installHooks('new');
    await window.fetch('https://api.x.com/graphql/qid/HomeLatestTimelineQuery', {
      method: 'POST',
      body: JSON.stringify({ variables: { count: 20, enableRanking: true }, queryId: 'qid' }),
    });

    const sent = JSON.parse(String(fetchSpy.mock.calls[0]?.[1]?.body));
    expect(sent.variables.enableRanking).toBe(true);
    expect(followingOrder()).toBe('popular');
  });

  it('writes followingRecent into the new-client cache via engine.boot() and keeps followingOrder() in sync', async () => {
    trackListeners();
    const fetchSpy = vi.fn<typeof fetch>(async () => new Response('{}', { status: 200 }));
    window.fetch = fetchSpy;
    root.setAttribute('data-app-env', 'prod');
    root.setAttribute('data-app-version', 'abc123');
    root.setAttribute('data-app-language', 'en');
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe() {}
        disconnect() {}
      },
    );
    cleanups.push(() => vi.unstubAllGlobals());

    vi.resetModules();
    const { saveSettings } = await import('../src/core/settings.ts');
    await saveSettings({ features: { following: { opts: { sort: 'recent' } } } });
    const { installHooks } = await import('../src/page/hooks.ts');
    const { boot } = await import('../src/content/engine.ts');
    const { followingOrder } = await import('../src/core/tweets.ts');

    installHooks('new');
    await boot();

    expect(cachedPageConfig('new').followingRecent).toBe(true);

    await window.fetch('https://api.x.com/graphql/qid/HomeLatestTimelineQuery', {
      method: 'POST',
      body: JSON.stringify({ variables: { count: 20, enableRanking: true }, queryId: 'qid' }),
    });
    const sent = JSON.parse(String(fetchSpy.mock.calls[0]?.[1]?.body));
    expect(sent.variables.enableRanking).toBe(false);
    expect(followingOrder()).toBe('recent');
  });

  it('caches both clients’ configs when settings load or change on the old client without leaking unsupported options, and sends only old’s config', async () => {
    trackListeners();
    const receivedConfigs: unknown[] = [];
    document.addEventListener(events.config, (event) => {
      receivedConfigs.push(JSON.parse((event as CustomEvent<string>).detail));
    });
    document.body.append(h('div', { id: 'react-root' }));

    vi.resetModules();
    const { saveSettings } = await import('../src/core/settings.ts');
    // Enable both following.sort (supported on both clients) and expand (old client only).
    await saveSettings({
      features: {
        following: { opts: { sort: 'recent' } },
        expand: { on: true, opts: { limit: '300' } },
      },
    });
    const { boot, updateSettings } = await import('../src/content/engine.ts');
    await boot();

    expect(cachedPageConfig('old')).toMatchObject({ followingRecent: true, expandPosts: 3 });
    expect(cachedPageConfig('new')).toMatchObject({ followingRecent: true, expandPosts: 0 });
    expect(receivedConfigs.at(-1)).toMatchObject({ followingRecent: true, expandPosts: 3 });

    // Changing following.sort on the old client immediately updates the new-client cache too.
    updateSettings((prev) => ({
      ...prev,
      features: { ...prev.features, following: { opts: { sort: 'popular' } } },
    }));
    expect(cachedPageConfig('old').followingRecent).toBe(false);
    expect(cachedPageConfig('new').followingRecent).toBe(false);
    updateSettings((prev) => ({
      ...prev,
      features: { ...prev.features, following: { opts: { sort: 'recent' } } },
    }));
    expect(cachedPageConfig('new').followingRecent).toBe(true);

    // Next new-client page starts warm from that cache and rewrites its very first request.
    const fetchSpy = vi.fn<typeof fetch>(async () => new Response('{}', { status: 200 }));
    window.fetch = fetchSpy;
    vi.resetModules();
    const { installHooks } = await import('../src/page/hooks.ts');
    installHooks('new');
    await window.fetch('https://api.x.com/graphql/qid/HomeLatestTimelineQuery', {
      method: 'POST',
      body: JSON.stringify({ variables: { count: 20, enableRanking: true }, queryId: 'qid' }),
    });
    const sent = JSON.parse(String(fetchSpy.mock.calls[0]?.[1]?.body));
    expect(sent.variables.enableRanking).toBe(false);
  });

  it('preserves a Popular pick across engine.boot() on a cold cache when sort is Recent, and clears it when neutral or disabled', async () => {
    trackListeners();
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe() {}
        disconnect() {}
      },
    );
    cleanups.push(() => vi.unstubAllGlobals());

    // Case 1: cold localStorage cache, sessionStorage holds Popular pick, saved settings have sort: recent.
    localStorage.clear();
    sessionStorage.setItem(FOLLOWING_POPULAR_KEY, '1');
    document.body.append(h('div', { id: 'react-root' }));

    vi.resetModules();
    const { saveSettings: save1 } = await import('../src/core/settings.ts');
    await save1({ features: { following: { opts: { sort: 'recent' } } } });
    const { installHooks: install1 } = await import('../src/page/hooks.ts');
    const { boot: boot1 } = await import('../src/content/engine.ts');
    install1('old');
    await boot1();
    expect(sessionStorage.getItem(FOLLOWING_POPULAR_KEY)).toBe('1');

    // Case 2: cold cache, everything neutral (following feature does not run) -> loaded settings clear the pick.
    for (const fn of cleanups.splice(0)) fn();
    XMLHttpRequest.prototype.open = originals.open;
    XMLHttpRequest.prototype.send = originals.send;
    XMLHttpRequest.prototype.abort = originals.abort;
    window.fetch = originals.fetch;
    history.pushState = originals.pushState;
    history.replaceState = originals.replaceState;
    trackListeners();
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe() {}
        disconnect() {}
      },
    );
    cleanups.push(() => vi.unstubAllGlobals());
    localStorage.clear();
    sessionStorage.setItem(FOLLOWING_POPULAR_KEY, '1');

    vi.resetModules();
    const { saveSettings: save2 } = await import('../src/core/settings.ts');
    await save2({});
    const { installHooks: install2 } = await import('../src/page/hooks.ts');
    const { boot: boot2 } = await import('../src/content/engine.ts');
    install2('old');
    await boot2();
    expect(sessionStorage.getItem(FOLLOWING_POPULAR_KEY)).toBeNull();

    // Case 3: master switch off while saved sort is still Recent -> switching Eleven off clears the pick.
    for (const fn of cleanups.splice(0)) fn();
    XMLHttpRequest.prototype.open = originals.open;
    XMLHttpRequest.prototype.send = originals.send;
    XMLHttpRequest.prototype.abort = originals.abort;
    window.fetch = originals.fetch;
    history.pushState = originals.pushState;
    history.replaceState = originals.replaceState;
    trackListeners();
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe() {}
        disconnect() {}
      },
    );
    cleanups.push(() => vi.unstubAllGlobals());
    localStorage.clear();
    sessionStorage.setItem(FOLLOWING_POPULAR_KEY, '1');

    vi.resetModules();
    const { saveSettings: save3 } = await import('../src/core/settings.ts');
    await save3({ disabled: true, features: { following: { opts: { sort: 'recent' } } } });
    const { installHooks: install3 } = await import('../src/page/hooks.ts');
    const { boot: boot3 } = await import('../src/content/engine.ts');
    install3('old');
    await boot3();
    expect(sessionStorage.getItem(FOLLOWING_POPULAR_KEY)).toBeNull();
  });

  it('stores Popular before X’s bubble handler sends a request in the same task, and ties Reload toast strictly to rewrites on this page load', async () => {
    document.body.style.backgroundColor = 'rgb(255, 255, 255)';
    vi.stubGlobal('matchMedia', () => ({
      matches: false,
      addEventListener() {},
      removeEventListener() {},
    }));

    const mountPage = async (opts: { storedPick?: boolean; checkedRow: 0 | 1 }) => {
      for (const fn of cleanups.splice(0)) fn();
      XMLHttpRequest.prototype.open = originals.open;
      XMLHttpRequest.prototype.send = originals.send;
      XMLHttpRequest.prototype.abort = originals.abort;
      window.fetch = originals.fetch;
      history.pushState = originals.pushState;
      history.replaceState = originals.replaceState;
      document.body.replaceChildren();
      document.getElementById('eleven-toast-host')?.remove();
      sessionStorage.clear();
      if (opts.storedPick) sessionStorage.setItem(FOLLOWING_POPULAR_KEY, '1');
      localStorage.setItem(
        PAGE_CONFIG_KEY,
        JSON.stringify({ ...defaultPageConfig, followingRecent: true }),
      );
      history.replaceState(null, '', '/home');

      trackListeners();
      const xhrOpenSpy = vi.fn();
      const xhrSendSpy = vi.fn();
      const xhrAbortSpy = vi.fn();
      XMLHttpRequest.prototype.open = xhrOpenSpy as unknown as typeof XMLHttpRequest.prototype.open;
      XMLHttpRequest.prototype.send = xhrSendSpy as unknown as typeof XMLHttpRequest.prototype.send;
      XMLHttpRequest.prototype.abort =
        xhrAbortSpy as unknown as typeof XMLHttpRequest.prototype.abort;

      vi.resetModules();
      const { installHooks } = await import('../src/page/hooks.ts');
      const { watchSortMenu: watchFresh } = await import('../src/features/following/sort-menu.ts');
      const { watch: watchDom } = await import('../src/core/dom.ts');
      const { receive: receiveEvent } = await import('../src/core/bridge.ts');
      const { setXPage: setPage } = await import('../src/x/page.ts');
      setPage('old');
      installHooks('old');

      const orders: string[] = [];
      const controller = new AbortController();
      cleanups.push(() => controller.abort());
      receiveEvent<string>(events.followingOrder, (order) => orders.push(order), controller.signal);

      const trusted = new WeakSet<Event>();
      const stopWatcher = watchFresh(
        {
          signal: controller.signal,
          watch: (selector, cb) => watchDom(selector, cb, controller.signal),
          onRoute: (cb) => cb(parseRoute('/home')),
        },
        { isTrusted: (event) => trusted.has(event) },
      );
      cleanups.push(stopWatcher);

      const check = () =>
        svg(
          '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path d="M5 12l5 5L20 7"/></svg>',
        );
      const { col, tabs } = oldClientTabs(1, false);
      tabs[1]?.setAttribute('aria-haspopup', 'menu');
      tabs[1]?.setAttribute('aria-expanded', 'true');
      tabs[1]?.append(check());
      const row0 = h(
        'div',
        { role: 'menuitem', tabindex: '0' },
        h('span', {}, 'Popular'),
        opts.checkedRow === 0 ? check() : false,
      );
      const row1 = h(
        'div',
        { role: 'menuitem', tabindex: '0' },
        h('span', {}, 'Recent'),
        opts.checkedRow === 1 ? check() : false,
      );
      const menu = h(
        'div',
        { role: 'menu', style: 'top: 53px; right: 16px;' },
        h('div', {}, h('span', {}, 'Sort posts by')),
        h('div', { 'data-testid': 'Dropdown' }, row0, row1),
      );
      document.body.append(col, h('div', { id: 'layers' }, h('div', {}, menu)));

      const clickRow = (row: HTMLElement) => {
        const click = new MouseEvent('click', { bubbles: true, button: 0 });
        trusted.add(click);
        row.dispatchEvent(click);
      };
      const sendFollowing = (enableRanking: boolean) => {
        const xhr = new XMLHttpRequest();
        xhr.open('POST', 'https://x.com/i/api/graphql/qid/HomeLatestTimeline');
        xhr.send(JSON.stringify({ variables: { count: 20, enableRanking }, queryId: 'qid' }));
      };
      const currentToast = () =>
        document
          .getElementById('eleven-toast-host')
          ?.shadowRoot?.querySelector('[role="status"] button')?.textContent;

      return { menu, row0, row1, clickRow, sendFollowing, xhrSendSpy, orders, currentToast };
    };

    try {
      // 1. After a rewritten request on this page load: picking row 1 shows Reload toast at once;
      // picking row 2 dismisses it; picking row 1 again on the same page load shows it again.
      const s1 = await mountPage({ checkedRow: 0 });
      s1.sendFollowing(true); // Rewritten to false by hooks.
      expect(JSON.parse(String(s1.xhrSendSpy.mock.calls[0]?.[0])).variables.enableRanking).toBe(
        false,
      );
      s1.clickRow(s1.row0);
      expect(s1.currentToast()).toBe('Reload');
      s1.clickRow(s1.row1);
      expect(s1.currentToast()).toBeUndefined();
      s1.clickRow(s1.row0);
      expect(s1.currentToast()).toBe('Reload');

      // 2. When nothing was rewritten (X's own request was Recent, check on row 2): picking row 1
      // stores Popular before X's bubble handler fires, leaves X's ranked request unrewritten,
      // and shows no toast.
      const s2 = await mountPage({ checkedRow: 1 });
      expect(s2.menu.getAttribute('data-eleven-following-sort')).toBeNull();
      s2.sendFollowing(false); // Already Recent -> not rewritten.
      s2.row0.addEventListener('click', () => s2.sendFollowing(true));
      s2.clickRow(s2.row0);
      expect(sessionStorage.getItem(FOLLOWING_POPULAR_KEY)).toBe('1');
      expect(JSON.parse(String(s2.xhrSendSpy.mock.calls[1]?.[0])).variables.enableRanking).toBe(
        true,
      );
      expect(s2.orders).toEqual(['recent', 'popular']);
      expect(s2.currentToast()).toBeUndefined();

      // 3. Page loaded with the pick stored (fresh installHooks, nothing rewritten): picking row 1
      // again (or switching to row 2 then back to row 1) shows no toast.
      const s3 = await mountPage({ storedPick: true, checkedRow: 0 });
      s3.sendFollowing(true); // Left unrewritten because pick is stored.
      expect(JSON.parse(String(s3.xhrSendSpy.mock.calls[0]?.[0])).variables.enableRanking).toBe(
        true,
      );
      s3.clickRow(s3.row0);
      expect(s3.currentToast()).toBeUndefined();
      s3.clickRow(s3.row1);
      s3.sendFollowing(false); // X switches to Recent itself -> not rewritten.
      s3.clickRow(s3.row0); // X switches back to its in-memory Popular copy -> no toast.
      expect(s3.currentToast()).toBeUndefined();
    } finally {
      vi.unstubAllGlobals();
      document.body.style.backgroundColor = '';
    }
  });
});
