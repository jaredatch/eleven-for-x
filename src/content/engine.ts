import { loadServices } from '../core/archives.ts';
import {
  cachedPageConfig,
  defaultPageConfig,
  events,
  type PageConfig,
  pageConfigKey,
  receive,
  send,
} from '../core/bridge.ts';
import { apply, applyCached, present, reapply } from '../core/classes.ts';
import { watch } from '../core/dom.ts';
import { type Feature, type FeatureContext, settingsOn } from '../core/feature.ts';
import { debug } from '../core/log.ts';
import { loadMenus } from '../core/menus.ts';
import { loadPeople, onPeopleChanged } from '../core/people.ts';
import { parseRoute, type Route, type RouteName } from '../core/route.ts';
import {
  loadSettings,
  onSettingsChanged,
  type ResolvedFeature,
  resolve,
  type Settings,
  type StoredSettings,
  saveSettings,
} from '../core/settings.ts';
import {
  addEntries,
  addTweets,
  type FollowingOrder,
  setFollowingOrder,
  type TimelineEntry,
  type TweetMeta,
} from '../core/tweets.ts';
import { addUsers, type UserMeta } from '../core/users.ts';
import { hasActiveWords, loadWords, onWordsChanged } from '../core/words.ts';
import { features } from '../features/index.ts';
import { followClient, saveClient, type XClient } from '../x/client.ts';
import { setXPage } from '../x/page.ts';
import { readStreamedPosts } from './streamed.ts';

interface Running {
  controller: AbortController;
  cleanup?: () => void;
  /** Serialized options, to detect changes that need a restart. */
  key: string;
}

let stored: StoredSettings = {};
let settings: Settings = resolve({}, features);
let route: Route = parseRoute(location.pathname);
/**
 * Which of X's clients this page is (x/client.ts). Undefined while the page hasn't said, early
 * in its parsing: nothing is applied or started until it has.
 */
let client: XClient | undefined;
/** Settings have loaded: before that, there is only the cache to go by. */
let ready = false;

const running = new Map<string, Running>();
const routeListeners = new Set<(route: Route) => void>();
const dataListeners = new Set<() => void>();
const settingsListeners = new Set<() => void>();

/** Calls every listener. One that throws doesn't keep the rest from hearing. */
function emit<A extends unknown[]>(listeners: Iterable<(...args: A) => void>, ...args: A) {
  for (const listener of listeners) {
    try {
      listener(...args);
    } catch (error) {
      console.error('[eleven]', error);
    }
  }
}

export const getStored = () => stored;
export const getSettings = () => settings;
export const getClient = (): XClient => client ?? 'old';

let saveTimer: ReturnType<typeof setTimeout> | undefined;
/** Serialized snapshots this tab has written whose storage echo hasn't come back yet. */
const ownWrites = new Set<string>();

/**
 * Applies a settings change in this tab immediately and saves it shortly after (storage.sync
 * allows ~2 writes a second, and sliders fire far faster). Other tabs follow via storage.
 */
export function updateSettings(change: (current: StoredSettings) => StoredSettings) {
  refresh(change(stored));
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    saveTimer = undefined;
    ownWrites.add(JSON.stringify(stored));
    saveSettings(stored).catch((error) => console.error('[eleven] could not save settings', error));
  }, 300);
}

/** Saves a pending change now, for a caller about to reload the page. */
export async function flushSettings() {
  if (!saveTimer) return;
  clearTimeout(saveTimer);
  saveTimer = undefined;
  ownWrites.add(JSON.stringify(stored));
  await saveSettings(stored);
}

/** Changes from other tabs and the popup. Echoes of our own writes would undo newer edits. */
function storageChanged(next: StoredSettings) {
  if (ownWrites.delete(JSON.stringify(next))) return;
  if (saveTimer) return; // A pending local edit is newer; it will overwrite this shortly.
  refresh(next);
}

export function onSettings(callback: () => void) {
  settingsListeners.add(callback);
  return () => settingsListeners.delete(callback);
}

/** `settings` are the ones for this client (settingsOn). */
function pageConfig(settings: Settings): PageConfig {
  const config: PageConfig = { ...defaultPageConfig, pace: [] };
  if (!settings.enabled) return config;
  for (const feature of features) {
    const state = settings.features[feature.id];
    if (!state?.on || !feature.page) continue;
    const { pace = [], ...rest } = feature.page(state.options as FeatureContext['options']);
    Object.assign(config, rest);
    for (const surface of pace) if (!config.pace.includes(surface)) config.pace.push(surface);
  }
  return config;
}

/** What a feature gets besides its options, until `signal` aborts. */
function contextFor(signal: AbortSignal): Omit<FeatureContext, 'options'> {
  const listen = <T>(set: Set<T>, callback: T) => {
    set.add(callback);
    signal.addEventListener('abort', () => set.delete(callback));
  };

  return {
    signal,
    watch: (selector, callback) => watch(selector, callback, signal),
    onRoute: (callback) => {
      listen(routeListeners, callback);
      callback(route);
    },
    onData: (callback) => listen(dataListeners, callback),
  };
}

function start(feature: Feature, state: ResolvedFeature) {
  const controller = new AbortController();
  const ctx: FeatureContext = {
    ...contextFor(controller.signal),
    options: state.options as FeatureContext['options'],
  };

  const entry: Running = { controller, key: JSON.stringify(state.options) };
  running.set(feature.id, entry);
  try {
    entry.cleanup = feature.run?.(ctx) ?? undefined;
  } catch (error) {
    console.error(`[eleven] ${feature.id} failed to start`, error);
  }
}

function stop(id: string) {
  const entry = running.get(id);
  if (!entry) return;
  running.delete(id);
  entry.controller.abort();
  try {
    entry.cleanup?.();
  } catch (error) {
    console.error(`[eleven] ${id} failed to stop`, error);
  }
}

/** Reading of posts that came without a response (streamed.ts), while it is on. */
let streamed: AbortController | undefined;
let streamedKey = '';

/** Routes whose streamed posts on X's new client a running feature will inspect. */
function streamedRoutes(settings: Settings): RouteName[] {
  if (!settings.enabled) return [];
  const routes = new Set<RouteName>();
  for (const feature of features) {
    const state = settings.features[feature.id];
    if (!state?.on) continue;
    if (feature.id === 'bots') {
      for (const name of ['home', 'list', 'profile', 'search', 'status'] as const) routes.add(name);
      continue;
    }
    if (feature.id === 'reply-triage') {
      const { highlight, unverified, newAccounts, fast, ratio, bot } = state.options;
      if (highlight || unverified || newAccounts !== 'off' || fast || ratio || bot) {
        routes.add('status');
      }
      continue;
    }
    if (feature.id === 'reposts') {
      const pace = feature.page?.(state.options as FeatureContext['options']).pace ?? [];
      if (pace.length) {
        routes.add('home');
        routes.add('list');
      }
      continue;
    }
    for (const surface of feature.page?.(state.options as FeatureContext['options']).pace ?? []) {
      if (surface === 'replies') routes.add('status');
      else if (surface === 'search') routes.add('search');
      else {
        routes.add('home');
        routes.add('list');
        routes.add('profile');
      }
    }
  }
  return [...routes].sort();
}

function readStreamed(routes: readonly RouteName[]) {
  const key = routes.join(',');
  if (key === streamedKey) return;
  streamed?.abort();
  streamedKey = key;
  streamed = routes.length ? new AbortController() : undefined;
  if (!streamed) return;
  try {
    readStreamedPosts(contextFor(streamed.signal), new Set(routes));
  } catch (error) {
    console.error('[eleven] could not look for streamed posts', error);
  }
}

function refresh(next: StoredSettings) {
  stored = next;
  settings = resolve(stored, features);
  if (client) applySettings(client);
  emit(settingsListeners);
}

function applySettings(client: XClient) {
  const here = settingsOn(settings, features, client);
  apply(present(here, features), client);
  const config = pageConfig(here);
  try {
    localStorage.setItem(pageConfigKey(client), JSON.stringify(config));
  } catch {}
  send(events.config, config);
  // Before the features start, and only on routes a running feature inspects on the new client.
  readStreamed(client === 'new' ? streamedRoutes(here) : []);

  for (const feature of features) {
    if (!feature.run) continue;
    const state = here.features[feature.id];
    const shouldRun = here.enabled && state?.on === true;
    const current = running.get(feature.id);
    if (current && (!shouldRun || current.key !== JSON.stringify(state?.options))) stop(feature.id);
    if (shouldRun && state && !running.has(feature.id)) start(feature, state);
  }
}

function navigated() {
  const next = parseRoute(location.pathname);
  if (next.path === route.path) return;
  route = next;
  mark();
  emit(routeListeners, route);
}

/**
 * Eleven's own attributes on <html>. `data-eleven-client="new"` is the gate for what doesn't
 * follow the master switch: the Eleven link in X's menu (core.css, nav.ts).
 */
function mark() {
  if (!client) return;
  const { dataset } = document.documentElement;
  const set = (name: string, value: string | undefined) => {
    if (dataset[name] === value) return;
    if (value === undefined) delete dataset[name];
    else dataset[name] = value;
  };
  set('elevenClient', client === 'new' ? 'new' : undefined);
  set('elevenRoute', route.name);
}

/**
 * On the new client, React's first render takes every attribute off <html>, Eleven's too. This
 * puts back what is missing before the page is painted. Not needed on the old client, whose
 * React never touches <html>.
 */
let keeper: MutationObserver | undefined;

function keepOnRoot() {
  if (keeper) return;
  let since = 0;
  let count = 0;
  keeper = new MutationObserver(() => {
    const root = document.documentElement;
    reapply();
    mark();
    // The settings view sets this one, and removes it when it closes (ui/settings/view.ts).
    if (document.getElementById('eleven-settings-host') && !('elevenSettings' in root.dataset)) {
      root.dataset.elevenSettings = '';
    }
    // What this callback just changed isn't news. Something that keeps undoing it all the same
    // wins in the end: two observers answering each other would freeze the page.
    const restored = keeper?.takeRecords().length;
    if (!restored) return;
    const now = Date.now();
    if (now - since > 1000) {
      since = now;
      count = 0;
    }
    if (++count < 20) return;
    debug('<html> keeps being changed back; leaving it');
    keeper?.disconnect();
  });
  // Its attributes, and its children for the <style> with Eleven's variables.
  keeper.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ['class', 'data-eleven-client', 'data-eleven-route', 'data-eleven-settings'],
    childList: true,
  });
}

/** Settles which client this is. Called again if the page turns out to be the other one. */
function setClient(next: XClient) {
  // Started again for the other client, and all of them, so that they start in their order.
  for (const id of [...running.keys()]) stop(id);
  readStreamed([]);
  client = next;
  setXPage(next);
  mark();
  if (next === 'new') keepOnRoot();
  else {
    keeper?.disconnect();
    keeper = undefined;
  }
  saveClient(next).catch(() => {});
  if (ready) return refresh(stored);
  applyCached(next);
  send(events.config, cachedPageConfig(next));
  // The settings may already be open (a deep link), drawn for the other client.
  emit(settingsListeners);
}

export async function boot() {
  followClient(setClient);

  receive(events.navigate, navigated);
  window.addEventListener('popstate', navigated);
  const dataArrived = () => emit(dataListeners);
  receive<TweetMeta[]>(events.tweets, (tweets) => {
    addTweets(tweets);
    dataArrived();
  });
  receive<UserMeta[]>(events.users, (users) => {
    addUsers(users);
    dataArrived();
  });
  receive<TimelineEntry[]>(events.entries, (entries) => {
    addEntries(entries);
    dataArrived();
  });
  receive<FollowingOrder>(events.followingOrder, (order) => {
    setFollowingOrder(order);
    dataArrived();
  });

  onSettingsChanged(storageChanged);
  const [loaded] = await Promise.all([
    loadSettings(),
    loadPeople(),
    loadServices(),
    loadMenus(),
    loadWords(),
  ]);
  // A rule for one person or a word filter can change what a feature asks the page script to pace.
  onPeopleChanged(() => refresh(stored));
  onWordsChanged(() => refresh(stored));
  ready = true;
  refresh(loaded);
}
