import { describe, expect, it } from 'vitest';
import { resolve } from '../src/core/settings.ts';
import { features } from '../src/features/index.ts';
import { flatten, type Item, pages } from '../src/ui/settings/pages.ts';
import { previews } from '../src/ui/settings/previews.ts';

const byId = new Map(features.map((feature) => [feature.id, feature]));
const items: Item[] = pages.flatMap((page) => page.blocks.flatMap((b) => flatten(b.items)));
const rows = items.flatMap((item) => ('feature' in item ? [item] : []));
const tables = items.flatMap((item) => ('table' in item ? [item] : []));

describe('settings pages', () => {
  it('places every option of every feature exactly once', () => {
    const placed = [
      ...rows.flatMap((row) => (row.option ? [`${row.feature}.${row.option}`] : [])),
      ...tables.flatMap((table) => table.options.map((key) => `${table.table}.${key}`)),
    ].sort();
    const all = features
      .flatMap((feature) => Object.keys(feature.options ?? {}).map((key) => `${feature.id}.${key}`))
      .sort();
    expect(placed).toEqual(all);
  });

  it('gives every feature that has a switch exactly one row for it', () => {
    const switches = rows
      .filter((row) => !row.option || row.off !== undefined)
      .map((r) => r.feature);
    const expected = features.filter((f) => f.default !== 'options').map((f) => f.id);
    expect([...switches].sort()).toEqual([...expected].sort());
  });

  it('joins a switch only with a choice, and puts eyes only on what can be hidden', () => {
    for (const row of rows) {
      const feature = byId.get(row.feature);
      expect(feature, `no feature ${row.feature}`).toBeDefined();
      const option = row.option ? feature?.options?.[row.option] : undefined;
      const name = `${row.feature}.${row.option}`;
      if (row.off !== undefined) expect(option?.type, name).toBe('choice');
      if (row.eye && option?.type === 'choice') {
        expect(option.choices.map((c) => c.value).sort(), name).toEqual(['hide', 'show']);
      } else if (row.eye && option) {
        expect(option.type, name).toBe('toggle');
      }
    }
  });

  it('builds a table only from choice options that share their choices', () => {
    for (const table of tables) {
      const choices = table.options.map((key) => {
        const option = byId.get(table.table)?.options?.[key];
        return option?.type === 'choice' ? option.choices : undefined;
      });
      for (const list of choices) expect(list).toEqual(choices[0]);
      expect(choices[0]).toBeDefined();
    }
  });

  it('has unique page ids, links that lead somewhere, and a status for a fresh install', () => {
    const ids = pages.map((page) => page.id);
    expect(new Set(ids).size).toBe(ids.length);
    const settings = resolve({}, features);
    for (const page of pages) {
      for (const block of page.blocks) if (block.link) expect(ids).toContain(block.link.to);
      expect(page.status(settings, { rules: 0, menus: {}, version: '1.0.0' })).not.toBe('');
    }
  });

  it('describes a fresh install', () => {
    const settings = resolve({}, features);
    const status = Object.fromEntries(
      pages.map((page) => [
        page.id,
        page.status(settings, { rules: 2, menus: {}, version: '1.0.0' }),
      ]),
    );
    expect(status).toEqual({
      menu: '9 hidden · condensed menu',
      pages: '2 hidden',
      'post-menus': 'X’s own menus',
      grok: 'Hidden everywhere',
      home: 'X’s own tab',
      filters: 'Bots, reply triage',
      reading: 'X’s layout',
      sharing: '3 of 3 on',
      people: '2 rules',
      eleven: 'On · version 1.0.0',
    });
  });

  it('says when the sidebar is condensed, in one phrase with the menu', () => {
    const status = (opts: Record<string, string | boolean>, column: string) =>
      pages
        .find((page) => page.id === 'menu')
        ?.status(
          resolve({ features: { layout: { opts }, menu: { opts: { column } } } }, features),
          { rules: 0, menus: {}, version: '1.0.0' },
        );
    expect(status({ sidebarWidth: 'condensed' }, 'condensed')).toBe(
      '9 hidden · condensed menu and sidebar',
    );
    expect(status({ sidebarWidth: 'condensed' }, 'default')).toBe('9 hidden · condensed sidebar');
    // The footer links count with the sidebar's modules.
    expect(status({ footer: false }, 'default')).toBe('8 hidden');
    // A hidden sidebar has no width to report.
    expect(status({ sidebarWidth: 'condensed', sidebar: 'hide' }, 'condensed')).toBe(
      '7 hidden · condensed menu',
    );
  });

  it('lets Following be in Recent order without opening Home on it', () => {
    // Catch-up needs Recent order; it must not take the option that clicks X's tab with it.
    const settings = resolve({ features: { following: { opts: { sort: 'recent' } } } }, features);
    expect(settings.features.following).toEqual({
      on: true,
      options: { open: false, sort: 'recent', hideForYou: false },
    });
    const home = pages.find((page) => page.id === 'home');
    expect(home?.status(settings, { rules: 0, menus: {}, version: '1.0.0' })).toBe(
      'X’s own tab · Recent order',
    );
  });

  it('sets the reply order without Reply triage', () => {
    // A reply order is not a filter: it must not need the filtering switch on.
    const settings = resolve(
      {
        features: {
          'post-page': { opts: { order: 'recent' } },
          'reply-triage': { on: false },
        },
      },
      features,
    );
    const state = settings.features['post-page'];
    expect(state?.on).toBe(true);
    expect(byId.get('post-page')?.page?.(state?.options as never)).toEqual({
      repliesRanking: 'Recency',
    });
    expect(resolve({}, features).features['post-page']?.on).toBe(false);
  });

  it('only defines previews for rows and blocks placed on a settings page', () => {
    const placedRows = new Set(
      rows.map((row) => (row.option ? `${row.feature}.${row.option}` : row.feature)),
    );
    const blockKeys = pages.flatMap((page) => page.blocks.flatMap((b) => b.preview ?? []));
    for (const key of blockKeys) expect(previews[key], `no preview "${key}"`).toBeDefined();
    const entries = Object.entries(previews);
    expect(entries.length).toBeGreaterThan(0);
    for (const [key, preview] of entries) {
      if (!blockKeys.includes(key)) {
        expect(placedRows.has(key), `preview "${key}" is not a placed row`).toBe(true);
        const [featureId, optionKey] = key.split('.');
        const feature = featureId ? byId.get(featureId) : undefined;
        expect(feature, `no feature "${featureId}" for preview "${key}"`).toBeDefined();
        if (optionKey) {
          expect(feature?.options?.[optionKey], `no option "${key}"`).toBeDefined();
        }
      }
      expect(preview.caption.trim(), `empty caption for "${key}"`).not.toBe('');
      const el = preview.draw();
      expect(el.tagName.toLowerCase()).toBe('svg');
      expect(el.getAttribute('viewBox')).toBe('0 0 300 170');
    }
  });
});
