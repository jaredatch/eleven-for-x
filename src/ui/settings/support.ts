import { getClient } from '../../content/engine.ts';
import { type Feature, type OptionValue, stateOn, supports } from '../../core/feature.ts';
import type { ResolvedFeature, Settings } from '../../core/settings.ts';
import { features } from '../../features/index.ts';
import { FOLLOWING_SETUP_NEEDS } from './following.ts';
import { type CustomId, flatten, type Item } from './pages.ts';

/**
 * What works on this page's client, for the settings. On X's new client a setting Eleven can't
 * act on yet is drawn at rest and can't be used, and nothing done there reaches what the reader
 * had set for it. On the old client everything works.
 */

/** Said once for a page, a block, a row with what is nested under it, or a single row. */
export const NOT_HERE = 'Not on X’s new version yet';

const byId = new Map(features.map((feature) => [feature.id, feature]));

export const works = (feature: Feature, option?: string): boolean =>
  supports(feature, getClient(), option);

/** What must work on this client for an editor the view draws itself. The others work anywhere. */
const editorNeeds: Partial<Record<CustomId, readonly (readonly [string, string?])[]>> = {
  followingSetup: FOLLOWING_SETUP_NEEDS,
  people: [['people']],
  services: [['archive']],
  postMenu: [['post-menus']],
  shareMenu: [['post-menus']],
  words: [['words']],
};

export function itemWorks(item: Item): boolean {
  if ('custom' in item) {
    const needs = editorNeeds[item.custom];
    if (!needs) return true;
    return needs.every(([id, option]) => {
      const feature = byId.get(id);
      return feature ? works(feature, option) : true;
    });
  }
  const id = 'table' in item ? item.table : item.feature;
  const feature = id ? byId.get(id) : undefined;
  if (!feature) return true;
  if ('table' in item) return item.options.some((key) => works(feature, key));
  return works(feature, item.option);
}

/** Whether nothing among these items, nested ones included, works here. */
export function noneWork(items: readonly Item[]): boolean {
  return items.length > 0 && flatten(items).every((item) => !itemWorks(item));
}

/** A feature as it is on this page: what doesn't work is off, and its options leave X alone. */
export function shownState(feature: Feature, state: ResolvedFeature): ResolvedFeature {
  const { on, options } = stateOn(feature, state, getClient());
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
  const states: Settings['features'] = {};
  for (const feature of features) {
    const state = settings.features[feature.id];
    if (state) states[feature.id] = shownState(feature, state);
  }
  return { ...settings, features: states };
}
