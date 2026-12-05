import { loadServices } from '../core/archives.ts';
import {
  defaultPageConfig,
  events,
  PAGE_CONFIG_KEY,
  type PageConfig,
  receive,
  send,
} from '../core/bridge.ts';
import { apply, applyCached, present, unapply } from '../core/classes.ts';
import { watch } from '../core/dom.ts';
import type { Feature, FeatureContext } from '../core/feature.ts';
import { loadMenus } from '../core/menus.ts';
import { loadPeople, onPeopleChanged } from '../core/people.ts';
import { parseRoute, type Route } from '../core/route.ts';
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
import { features } from '../features/index.ts';
import { detectClient, recheckClient, saveClient, type XClient } from '../x/client.ts';

interface Running {
  controller: AbortController;
  cleanup?: () => void;
  /** Serialized options, to detect changes that need a restart. */
  key: string;
}

let stored: StoredSettings = {};
let settings: Settings = resolve({}, features);
let route: Route = parseRoute(location.pathname);
/** Which of X's clients this page is. On the new one Eleven is switched off (x/client.ts). */
let client: XClient = 'old';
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
export const getClient = () => client;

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

function pageConfig(): PageConfig {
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

function start(feature: Feature, state: ResolvedFeature) {
  const controller = new AbortController();
  const { signal } = controller;
  const listen = <T>(set: Set<T>, callback: T) => {
    set.add(callback);
    signal.addEventListener('abort', () => set.delete(callback));
  };

  const ctx: FeatureContext = {
    options: state.options as FeatureContext['options'],
    signal,
    watch: (selector, callback) => watch(selector, callback, signal),
    onRoute: (callback) => {
      listen(routeListeners, callback);
      callback(route);
    },
    onData: (callback) => listen(dataListeners, callback),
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

function refresh(next: StoredSettings) {
  stored = next;
  settings = resolve(stored, features);
  // X's new client: no classes, no features, and a page config with everything off. Neither
  // cache is written, so the next page on the old client starts from what was last true there.
  const off = client === 'new';
  if (off) {
    unapply();
    send(events.config, defaultPageConfig);
  } else {
    apply(present(settings, features));
    const config = pageConfig();
    try {
      localStorage.setItem(PAGE_CONFIG_KEY, JSON.stringify(config));
    } catch {}
    send(events.config, config);
  }

  for (const feature of features) {
    if (!feature.run) continue;
    const state = settings.features[feature.id];
    const shouldRun = !off && settings.enabled && state?.on === true;
    const current = running.get(feature.id);
    if (current && (!shouldRun || current.key !== JSON.stringify(state?.options))) stop(feature.id);
    if (shouldRun && state && !running.has(feature.id)) start(feature, state);
  }

  emit(settingsListeners);
}

function navigated() {
  const next = parseRoute(location.pathname);
  if (next.path === route.path) return;
  route = next;
  if (client === 'old') document.documentElement.dataset.elevenRoute = route.name;
  emit(routeListeners, route);
}

/**
 * Settles which client this is. `data-eleven-client="new"` on <html> is the gate for what
 * doesn't follow the master switch: the Eleven link in X's menu (core.css, nav.ts).
 */
function setClient(next: XClient) {
  client = next;
  const root = document.documentElement;
  if (next === 'new') {
    root.dataset.elevenClient = 'new';
    delete root.dataset.elevenRoute;
  } else {
    delete root.dataset.elevenClient;
    root.dataset.elevenRoute = route.name;
  }
  saveClient(next).catch(() => {});
  if (ready) return refresh(stored);
  if (next === 'new') {
    unapply();
    send(events.config, defaultPageConfig);
  } else applyCached();
  // The settings may already be open (a deep link), with or without the notice.
  emit(settingsListeners);
}

export async function boot() {
  setClient(detectClient());
  recheckClient(client, setClient);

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
  const [loaded] = await Promise.all([loadSettings(), loadPeople(), loadServices(), loadMenus()]);
  // A rule for one person can change what a feature asks the page script to pace.
  onPeopleChanged(() => refresh(stored));
  ready = true;
  refresh(loaded);
}
