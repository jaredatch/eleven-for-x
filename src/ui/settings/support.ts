import { getClient } from '../../content/engine.ts';
import {
  type Feature,
  type OptionValue,
  settingsOn,
  stateOn,
  supports,
} from '../../core/feature.ts';
import type { ResolvedFeature, Settings, StoredSettings } from '../../core/settings.ts';
import { features } from '../../features/index.ts';
import { runsOn } from '../../x/client.ts';
import { type CustomId, flatten, type Item } from './pages.ts';

/**
 * What works on this page's client, for the settings. On X's new client a setting Eleven can't
 * act on yet is drawn at rest and can't be used, and nothing done there reaches what the reader
 * had set for it. On the old client, and where Eleven sits the page out as a whole (its notice
 * says so), everything counts as working and the settings are what they always were.
 */

/** Said once for a page, a block, a row with what is nested under it, or a single row. */
export const NOT_HERE = 'Not on X’s new version yet';

const byId = new Map(features.map((feature) => [feature.id, feature]));

export function works(feature: Feature, option?: string): boolean {
  const client = getClient();
  return !runsOn(client) || supports(feature, client, option);
}

/** The feature behind an editor the view draws itself. The others work anywhere. */
const editorOf: Partial<Record<CustomId, string>> = {
  people: 'reposts',
  services: 'archive',
  postMenu: 'post-menus',
  shareMenu: 'post-menus',
};

export function itemWorks(item: Item): boolean {
  const id = 'custom' in item ? editorOf[item.custom] : 'table' in item ? item.table : item.feature;
  const feature = id ? byId.get(id) : undefined;
  if (!feature) return true;
  if ('table' in item) return item.options.some((key) => works(feature, key));
  return works(feature, 'option' in item ? item.option : undefined);
}

/** Whether nothing among these items, nested ones included, works here. */
export function noneWork(items: readonly Item[]): boolean {
  return items.length > 0 && flatten(items).every((item) => !itemWorks(item));
}

/** A feature as it is on this page: what doesn't work is off, and its options leave X alone. */
export function shownState(feature: Feature, state: ResolvedFeature): ResolvedFeature {
  const client = getClient();
  if (!runsOn(client)) return state;
  const { on, options } = stateOn(feature, state, client);
  if (works(feature)) return { on, options };
  const rest: Record<string, OptionValue> = {};
  for (const [key, option] of Object.entries(feature.options ?? {})) {
    const neutral = option.type === 'toggle' ? false : option.neutral;
    // Without a neutral value there is only the reader's own to show.
    const value = neutral ?? options[key];
    if (value !== undefined) rest[key] = value;
  }
  return { on, options: rest };
}

/** The settings as they are on this page, for the line under each page's title. */
export function shownSettings(settings: Settings): Settings {
  const client = getClient();
  if (!runsOn(client)) return settings;
  const states: Settings['features'] = {};
  for (const feature of features) {
    const state = settings.features[feature.id];
    if (state) states[feature.id] = shownState(feature, state);
  }
  return { ...settingsOn(settings, features, client), features: states };
}

/** The part of the reader's settings that doesn't work here, which a reset leaves as it is. */
export function outOfReach(stored: StoredSettings): StoredSettings {
  const kept: NonNullable<StoredSettings['features']> = {};
  for (const feature of features) {
    const saved = stored.features?.[feature.id];
    if (!saved) continue;
    if (!works(feature)) {
      kept[feature.id] = saved;
      continue;
    }
    const opts = Object.entries(saved.opts ?? {}).filter(([key]) => !works(feature, key));
    if (opts.length) kept[feature.id] = { opts: Object.fromEntries(opts) };
  }
  return Object.keys(kept).length ? { features: kept } : {};
}
