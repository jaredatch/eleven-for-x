import { describe, expect, it } from 'vitest';
import { defaultServices } from '../src/core/archives.ts';
import { defineFeature, type Feature } from '../src/core/feature.ts';
import {
  exportSettings,
  parseImport,
  resolve,
  withEnabled,
  withFeatureOn,
  withOption,
} from '../src/core/settings.ts';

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

  it('round-trips word filters, keeping invalid patterns and dropping non-strings', () => {
    const words = ['MRR', '/airdrop|giveaway/i', '/[unclosed/i'];
    const text = exportSettings(
      { settings: {}, people: {}, words, archives: [], menus: {} },
      '0.1.0',
    );
    expect(parseImport(text, [demo]).words).toEqual(words);

    const bad = { ...JSON.parse(text), words: ['  MRR  ', '', 'MRR', 42, null, 'web3'] };
    expect(parseImport(JSON.stringify(bad), [demo]).words).toEqual(['MRR', 'web3']);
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
