import type { XClient } from '../x/client.ts';
import type { PageConfig } from './bridge.ts';
import type { Route, RouteName } from './route.ts';
import type { ResolvedFeature, Settings } from './settings.ts';

interface BaseOption {
  label: string;
  description?: string;
  /** Phrases in the description that link out (phrase → address), e.g. to credit a source. */
  links?: Record<string, string>;
  /** Trusted inline SVG markup (24×24, currentColor) shown next to the label in a settings table. */
  icon?: string;
}

export interface ToggleOption extends BaseOption {
  type: 'toggle';
  default: boolean;
}

export interface ChoiceOption<V extends string = string> extends BaseOption {
  type: 'choice';
  default: V;
  choices: readonly { value: V; label: string }[];
  /** The choice that leaves X as it is, when there is one. Settings show it without the accent. */
  neutral?: V;
}

export interface RangeOption extends BaseOption {
  type: 'range';
  default: number;
  min: number;
  max: number;
  step: number;
  /** Appended to the CSS variable value, e.g. 'px'. */
  unit?: string;
  /** The value that leaves X as it is, when there is one. */
  neutral?: number;
}

export type Option = ToggleOption | ChoiceOption | RangeOption;
export type OptionValue = boolean | string | number;
export type OptionSchema = Record<string, Option>;

export type OptionValues<O extends OptionSchema> = {
  [K in keyof O]: O[K] extends ToggleOption
    ? boolean
    : O[K] extends ChoiceOption<infer V>
      ? V
      : number;
};

/** Everything a running feature can touch. Anything registered here is cleaned up on stop. */
export interface FeatureContext<O extends OptionSchema = OptionSchema> {
  options: OptionValues<O>;
  /** Aborted when the feature stops; pass to addEventListener. */
  signal: AbortSignal;
  /** Calls `callback` once for every current and future element matching `selector`. */
  watch(selector: string, callback: (el: HTMLElement) => void): void;
  /** Calls `callback` now and on every client-side navigation. */
  onRoute(callback: (route: Route) => void): void;
  /**
   * Calls `callback` whenever X loads more posts or accounts (read from X's own API responses;
   * see core/tweets.ts and core/users.ts). DOM may appear before its data, so features re-check
   * pending elements here.
   */
  onData(callback: () => void): void;
}

export interface Feature<O extends OptionSchema = OptionSchema> {
  /** Kebab-case. Becomes the `eleven-<id>` class on <html>. Never rename once shipped. */
  id: string;
  name: string;
  description: string;
  /**
   * Enabled on a fresh install. `'options'` is a feature with no switch of its own (a list of
   * things to hide, say): it is on whenever one of its options is set away from X's own way,
   * so with everything neutral X is left untouched. Each of its options says which value that
   * is (`neutral`; for a toggle it is off).
   */
  default: boolean | 'options';
  /**
   * What works on X's new client (x/client.ts). Missing: nothing. `true`: all of it. A list: the
   * feature with only these options; the others count as neutral there. An option that has no
   * neutral value can't be left out of the list (tests/registry.test.ts).
   */
  newClient?: true | readonly string[];
  keywords?: string[];
  options?: O;
  /** A live line under the description in the settings panel, e.g. a running count. */
  note?(): Promise<string | undefined>;
  /** Settings for the page script (request tweaks, feature switches) while enabled. */
  page?(options: OptionValues<O>): Partial<PageConfig>;
  /**
   * The routes where this feature judges posts while enabled, so that on X's new client the posts
   * X put in the page's HTML are looked up there and nowhere else (content/streamed.ts). Missing:
   * wherever its `pace` says it can shorten a page.
   */
  reads?(options: OptionValues<O>): readonly RouteName[];
  /** Runs in the content script while enabled. Restarted when options change. */
  run?(ctx: FeatureContext<O>): void | (() => void);
}

export function defineFeature<const O extends OptionSchema = Record<never, Option>>(
  feature: Feature<O>,
): Feature<O> {
  return feature;
}

/** Whether `value` leaves X as it is: a toggle that is off, or an option at its `neutral`. */
export function isNeutral(option: Option, value: OptionValue | undefined): boolean {
  return option.type === 'toggle' ? value !== true : value === option.neutral;
}

/** Whether a feature, or one of its options, works on this client. */
export function supports(feature: Feature, client: XClient, option?: string): boolean {
  if (client === 'old' || feature.newClient === true) return true;
  if (!feature.newClient) return false;
  return option === undefined || feature.newClient.includes(option);
}

/**
 * A feature's state on this client: as the reader set it, except that what the client doesn't
 * support is off or neutral. Classes, page config, run() and the settings all go by this.
 */
export function stateOn(
  feature: Feature,
  state: ResolvedFeature,
  client: XClient,
): ResolvedFeature {
  if (!supports(feature, client)) return { ...state, on: false };
  const schema = Object.entries(feature.options ?? {});
  const options = { ...state.options };
  let { on } = state;
  for (const [key, option] of schema) {
    if (supports(feature, client, key)) continue;
    const neutral = option.type === 'toggle' ? false : option.neutral;
    // Nothing stands for "leave X alone", so the feature can't run without this option.
    if (neutral === undefined) on = false;
    else options[key] = neutral;
  }
  // A list of choices is on because of one of them, which may just have been taken away.
  if (feature.default === 'options') {
    on &&= schema.some(([key, option]) => !isNeutral(option, options[key]));
  }
  return { on, options };
}

/** The reader's settings as they apply on this client. */
export function settingsOn(
  settings: Settings,
  features: readonly Feature[],
  client: XClient,
): Settings {
  const states: Settings['features'] = {};
  for (const feature of features) {
    const state = settings.features[feature.id];
    if (state) states[feature.id] = stateOn(feature, state, client);
  }
  return { enabled: settings.enabled, features: states };
}
