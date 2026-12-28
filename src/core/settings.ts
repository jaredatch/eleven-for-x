import { type ArchiveService, validServices } from './archives.ts';
import { type Feature, isNeutral, type Option, type OptionValue } from './feature.ts';
import { type Menus, validMenus } from './menus.ts';
import { type People, validPeople } from './people.ts';
import { validWords, type WordEntry } from './words.ts';

/**
 * What's persisted in storage.sync: only differences from the defaults, so defaults can
 * improve over time for everyone who hasn't touched a setting.
 */
export interface StoredSettings {
  disabled?: boolean;
  features?: Record<string, StoredFeature>;
}

export interface StoredFeature {
  on?: boolean;
  opts?: Record<string, OptionValue>;
}

export interface ResolvedFeature {
  on: boolean;
  options: Record<string, OptionValue>;
}

export interface Settings {
  enabled: boolean;
  features: Record<string, ResolvedFeature>;
}

const KEY = 'settings';

function validValue(option: Option, value: unknown): OptionValue {
  switch (option.type) {
    case 'toggle':
      return typeof value === 'boolean' ? value : option.default;
    case 'choice':
      return option.choices.some((c) => c.value === value) ? (value as string) : option.default;
    case 'range':
      return typeof value === 'number' && Number.isFinite(value)
        ? Math.min(option.max, Math.max(option.min, value))
        : option.default;
  }
}

/** The master switch: on unless the reader turned Eleven off. */
export const isEnabled = (stored: StoredSettings) => stored.disabled !== true;

export function resolve(stored: StoredSettings, features: readonly Feature[]): Settings {
  const resolved: Settings = { enabled: isEnabled(stored), features: {} };
  for (const feature of features) {
    const saved = stored.features?.[feature.id];
    const options: Record<string, OptionValue> = {};
    for (const [key, option] of Object.entries(feature.options ?? {})) {
      options[key] = validValue(option, saved?.opts?.[key]);
    }
    // A feature without a switch is on as soon as any option asks something of it.
    const on =
      feature.default === 'options'
        ? Object.entries(feature.options ?? {}).some(([key, o]) => !isNeutral(o, options[key]))
        : typeof saved?.on === 'boolean'
          ? saved.on
          : feature.default;
    resolved.features[feature.id] = { on, options };
  }
  return resolved;
}

function withFeature(
  stored: StoredSettings,
  id: string,
  update: (current: StoredFeature) => StoredFeature,
): StoredSettings {
  const features = { ...stored.features };
  const next = update({ ...features[id], opts: { ...features[id]?.opts } });
  if (next.opts && Object.keys(next.opts).length === 0) delete next.opts;
  if (next.on === undefined && !next.opts) delete features[id];
  else features[id] = next;
  return { ...stored, features };
}

export function withFeatureOn(stored: StoredSettings, feature: Feature, on: boolean) {
  return withFeature(stored, feature.id, ({ on: _, ...rest }) =>
    on === feature.default || feature.default === 'options' ? rest : { ...rest, on },
  );
}

export function withOption(
  stored: StoredSettings,
  feature: Feature,
  key: string,
  value: OptionValue,
) {
  const option = feature.options?.[key];
  if (!option) return stored;
  return withFeature(stored, feature.id, (current) => {
    const opts = { ...current.opts };
    const valid = validValue(option, value);
    if (valid === option.default) delete opts[key];
    else opts[key] = valid;
    return { ...current, opts };
  });
}

export function withEnabled(stored: StoredSettings, enabled: boolean): StoredSettings {
  const { disabled: _, ...rest } = stored;
  return enabled ? rest : { ...rest, disabled: true };
}

export async function loadSettings(): Promise<StoredSettings> {
  const data = await chrome.storage.sync.get(KEY);
  const stored = data[KEY];
  return stored && typeof stored === 'object' ? (stored as StoredSettings) : {};
}

export function saveSettings(stored: StoredSettings): Promise<void> {
  return chrome.storage.sync.set({ [KEY]: stored });
}

export function onSettingsChanged(callback: (stored: StoredSettings) => void) {
  const listener = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
    if (area === 'sync' && KEY in changes)
      callback((changes[KEY]?.newValue ?? {}) as StoredSettings);
  };
  chrome.storage.onChanged.addListener(listener);
  return () => chrome.storage.onChanged.removeListener(listener);
}

/**
 * What an export file carries: the settings, and what is kept on this device (the per-person
 * rules, the word filters, the archive services and the post menus).
 */
export interface Exported {
  settings: StoredSettings;
  people: People;
  words: readonly WordEntry[];
  archives: readonly ArchiveService[];
  menus: Menus;
}

export function exportSettings(
  { settings, people, words, archives, menus }: Exported,
  version: string,
): string {
  return JSON.stringify(
    { app: 'eleven', version, settings, people, words, archives, menus },
    null,
    2,
  );
}

/** Keeps what this version understands from imported settings, as it would have stored them. */
function validSettings(data: unknown, features: readonly Feature[]): StoredSettings {
  const stored = data as StoredSettings;
  let valid: StoredSettings = stored.disabled === true ? { disabled: true } : {};
  for (const feature of features) {
    const saved = stored.features?.[feature.id];
    if (typeof saved?.on === 'boolean') valid = withFeatureOn(valid, feature, saved.on);
    for (const [key, value] of Object.entries(saved?.opts ?? {})) {
      valid = withOption(valid, feature, key, value);
    }
  }
  return valid;
}

export function parseImport(text: string, features: readonly Feature[]): Exported {
  const data: unknown = JSON.parse(text);
  if (!data || typeof data !== 'object' || (data as { app?: unknown }).app !== 'eleven') {
    throw new Error('This file is not an Eleven settings export.');
  }
  const { settings, people, words, archives, menus } = data as Record<string, unknown>;
  if (!settings || typeof settings !== 'object') throw new Error('The export has no settings.');
  return {
    settings: validSettings(settings, features),
    people: validPeople(people),
    words: validWords(words),
    archives: validServices(archives),
    menus: validMenus(menus),
  };
}
