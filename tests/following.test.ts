// Following on both of X's clients: opening Home on Following, hiding the For you tab,
// Following order on the first request from the per-client cache, and followingOrder().

import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  cachedPageConfig,
  defaultPageConfig,
  events,
  PAGE_CONFIG_KEY,
  pageConfigKey,
} from '../src/core/bridge.ts';
import { present } from '../src/core/classes.ts';
import { h } from '../src/core/dom.ts';
import { type FeatureContext, settingsOn, supports } from '../src/core/feature.ts';
import { parseRoute, type Route } from '../src/core/route.ts';
import { resolve } from '../src/core/settings.ts';
import following from '../src/features/following/index.ts';
import { features } from '../src/features/index.ts';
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
    watch: () => {},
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
  setXPage('old');
  history.replaceState(null, '', '/');
});

afterEach(() => {
  setXPage('old');
  document.head.replaceChildren();
  document.body.replaceChildren();
  for (const { name } of [...root.attributes]) root.removeAttribute(name);
  localStorage.clear();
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
      (rule): rule is CSSStyleRule => rule.type === 1,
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
});
