import { describe, expect, it } from 'vitest';
import { defaultServices } from '../src/core/archives.ts';
import { present } from '../src/core/classes.ts';
import { defineFeature, type Feature, settingsOn } from '../src/core/feature.ts';
import {
  exportSettings,
  parseImport,
  resolve,
  withEnabled,
  withFeatureOn,
  withOption,
} from '../src/core/settings.ts';
import catchUp from '../src/features/catch-up/index.ts';

const demo = defineFeature({
  id: 'demo',
  name: 'Demo',
  description: '',
  default: true,
  options: {
    flag: { type: 'toggle', default: true, label: 'Flag' },
    mode: {
      type: 'choice',
      default: 'a',
      label: 'Mode',
      choices: [
        { value: 'a', label: 'A' },
        { value: 'b', label: 'B' },
      ],
    },
    width: { type: 'range', default: 600, min: 600, max: 1000, step: 20, label: 'Width' },
  },
});
const features: Feature[] = [demo];

describe('resolve', () => {
  it('uses defaults when nothing is stored', () => {
    expect(resolve({}, features)).toEqual({
      enabled: true,
      features: { demo: { on: true, options: { flag: true, mode: 'a', width: 600 } } },
    });
  });

  it('ignores stored values that no longer fit the schema', () => {
    const settings = resolve(
      { features: { demo: { on: 'yes' as never, opts: { flag: 1, mode: 'z', width: 5000 } } } },
      features,
    );
    expect(settings.features.demo).toEqual({
      on: true,
      options: { flag: true, mode: 'a', width: 1000 },
    });
  });

  it('ignores a saved catch-up stop option without error and drops it on import', () => {
    const baseline = resolve({ features: { 'catch-up': { on: true } } }, [catchUp]);
    for (const stop of [true, false]) {
      const stored = { features: { 'catch-up': { on: true, opts: { stop } } } };
      const resolved = resolve(stored, [catchUp]);
      expect(resolved).toEqual(baseline);
      expect(settingsOn(resolved, [catchUp], 'old')).toEqual(baseline);
      expect(settingsOn(resolved, [catchUp], 'new')).toEqual(baseline);
      expect(present(resolved, [catchUp])).toEqual(present(baseline, [catchUp]));

      const imported = parseImport(
        JSON.stringify({ app: 'eleven', version: '1.2.0', settings: stored }),
        [catchUp],
      );
      expect(imported.settings).toEqual({ features: { 'catch-up': { on: true } } });
    }
  });
});

describe('a feature without a switch', () => {
  const list = defineFeature({
    id: 'list',
    name: 'List',
    description: '',
    default: 'options',
    options: {
      one: { type: 'toggle', default: false, label: 'One' },
      mode: {
        type: 'choice',
        default: 'x',
        label: 'Mode',
        choices: [
          { value: 'x', label: 'X' },
          { value: 'b', label: 'B' },
        ],
        neutral: 'x',
      },
    },
  });

  it('is off while every option leaves X as it is', () => {
    expect(resolve({}, [list]).features.list?.on).toBe(false);
  });

  it('is on as soon as one option asks something of it', () => {
    expect(resolve(withOption({}, list, 'one', true), [list]).features.list?.on).toBe(true);
    expect(resolve(withOption({}, list, 'mode', 'b'), [list]).features.list?.on).toBe(true);
  });

  it('ignores a stored switch', () => {
    const stored = { features: { list: { on: true } } };
    expect(resolve(stored, [list]).features.list?.on).toBe(false);
    expect(withFeatureOn({}, list, true)).toEqual({ features: {} });
  });
});

describe('storing changes', () => {
  it('stores only differences from the defaults', () => {
    let stored = withOption({}, demo, 'mode', 'b');
    expect(stored).toEqual({ features: { demo: { opts: { mode: 'b' } } } });

    stored = withOption(stored, demo, 'mode', 'a');
    expect(stored).toEqual({ features: {} });
  });

  it('prunes a feature switched back to its default', () => {
    const off = withFeatureOn({}, demo, false);
    expect(off).toEqual({ features: { demo: { on: false } } });
    expect(withFeatureOn(off, demo, true)).toEqual({ features: {} });
  });

  it('toggles the master switch', () => {
    expect(withEnabled({}, false)).toEqual({ disabled: true });
    expect(withEnabled({ disabled: true }, true)).toEqual({});
  });
});

describe('parseImport', () => {
  it('accepts an Eleven export', () => {
    const text = JSON.stringify({ app: 'eleven', version: '0.1.0', settings: { disabled: true } });
    // An export that names no archive services gets the ones Eleven ships with.
    expect(parseImport(text, [demo])).toEqual({
      settings: { disabled: true },
      people: {},
      words: [],
      archives: defaultServices,
      menus: {},
    });
  });

  it('round-trips per-person rules, dropping anything malformed', () => {
    const people = { '12': { handle: 'someone', reposts: 'hide' as const } };
    const text = exportSettings(
      { settings: {}, people, words: [], archives: [], menus: {} },
      '0.1.0',
    );
    expect(parseImport(text, [demo]).people).toEqual(people);

    const bad = { ...JSON.parse(text), people: { x: { handle: 'a', reposts: 'hide' }, '13': {} } };
    expect(parseImport(JSON.stringify(bad), [demo]).people).toEqual({});
  });

  it('round-trips word filters in the object shape and reads legacy strings', () => {
    const words = [
      { text: 'MRR' },
      { text: 'US', case: true as const },
      { text: 'coin', inside: true as const },
      { text: 'AI', case: true as const, inside: true as const },
      { text: '/airdrop|giveaway/i' },
      { text: '/[unclosed/i' },
    ];
    const text = exportSettings(
      { settings: {}, people: {}, words, archives: [], menus: {} },
      '0.1.0',
    );
    expect(parseImport(text, [demo]).words).toEqual(words);

    // Earlier dev builds exported bare strings; objects with junk or false flags are normalized;
    // pattern entries never keep case/inside flags.
    const mixed = {
      ...JSON.parse(text),
      words: [
        '  MRR  ',
        '',
        { text: 'MRR', case: true },
        42,
        null,
        { text: 'web3', case: false, inside: 'yes' },
        { text: 'US', case: true },
        { text: '/foo/i', case: true, inside: true },
      ],
    };
    expect(parseImport(JSON.stringify(mixed), [demo]).words).toEqual([
      { text: 'MRR' },
      { text: 'web3' },
      { text: 'US', case: true },
      { text: '/foo/i' },
    ]);
  });

  it('round-trips archive services, dropping anything malformed', () => {
    const archives = [{ name: 'Mine', url: 'https://example.com/{url}' }];
    const text = exportSettings(
      { settings: {}, people: {}, words: [], archives, menus: {} },
      '0.1.0',
    );
    expect(parseImport(text, [demo]).archives).toEqual(archives);

    const bad = { ...JSON.parse(text), archives: [...archives, { name: 'Bad', url: 'nope' }, 7] };
    expect(parseImport(JSON.stringify(bad), [demo]).archives).toEqual(archives);
    // Removing every service is a choice, and is kept.
    expect(parseImport(JSON.stringify({ ...bad, archives: [] }), [demo]).archives).toEqual([]);
  });

  it('keeps only the settings this version understands', () => {
    const settings = {
      disabled: 'yes',
      junk: [1, 2],
      features: {
        demo: { on: false, opts: { mode: 'b', flag: 'no', gone: true } },
        removed: { on: true },
      },
    };
    const text = JSON.stringify({ app: 'eleven', version: '0.1.0', settings });
    expect(parseImport(text, [demo]).settings).toEqual({
      features: { demo: { on: false, opts: { mode: 'b' } } },
    });
  });

  it('rejects anything else', () => {
    expect(() => parseImport('{"hello":1}', [demo])).toThrow(/not an Eleven/);
  });
});
