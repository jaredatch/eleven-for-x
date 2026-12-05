import type { PageConfig } from './bridge.ts';
import type { Route } from './route.ts';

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
  keywords?: string[];
  options?: O;
  /** A live line under the description in the settings panel, e.g. a running count. */
  note?(): Promise<string | undefined>;
  /** Settings for the page script (request tweaks, feature switches) while enabled. */
  page?(options: OptionValues<O>): Partial<PageConfig>;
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
