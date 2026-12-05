import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { features } from '../src/features/index.ts';

const dirs = readdirSync('src/features', { withFileTypes: true })
  .filter((d) => d.isDirectory())
  .map((d) => d.name);

describe('feature registry', () => {
  it('registers every feature folder, once, under its folder name', () => {
    expect(features.map((f) => f.id).sort()).toEqual([...dirs].sort());
  });

  it('bundles every feature stylesheet', () => {
    const styles = readFileSync('src/features/styles.css', 'utf8');
    for (const dir of dirs) {
      if (existsSync(`src/features/${dir}/style.css`)) {
        expect(styles, `${dir}/style.css missing from styles.css`).toContain(`./${dir}/style.css`);
      }
    }
  });

  it('uses kebab-case ids, which become class names', () => {
    for (const { id } of features) expect(id).toMatch(/^[a-z]+(-[a-z]+)*$/);
  });

  it('says which value of each option leaves X alone, for a feature without a switch', () => {
    for (const feature of features) {
      if (feature.default !== 'options') continue;
      for (const [key, option] of Object.entries(feature.options ?? {})) {
        if (option.type === 'toggle') continue;
        expect(option.neutral, `${feature.id}: ${key} needs a neutral value`).toBeDefined();
      }
      // A fresh install may hide things, but then says so option by option, not with a switch.
      expect(Object.keys(feature.options ?? {}).length).toBeGreaterThan(0);
    }
  });
});
