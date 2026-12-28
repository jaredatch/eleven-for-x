import { describe, expect, it, vi } from 'vitest';
import {
  countRules,
  validPeople,
  withoutPerson,
  withPersonRule,
  withRepostRule,
} from '../src/core/people.ts';
import { exportSettings, parseImport } from '../src/core/settings.ts';

describe('withRepostRule', () => {
  const rule = withRepostRule({}, '42', 'someone', 'hide');

  it('keeps one rule per account, under its id', () => {
    expect(rule).toEqual({ '42': { handle: 'someone', reposts: 'hide' } });
    // The handle changed since; the rule is still theirs.
    expect(withRepostRule(rule, '42', 'renamed', 'show')).toEqual({
      '42': { handle: 'renamed', reposts: 'show' },
    });
  });

  it('forgets the account when its rule is cleared', () => {
    expect(withRepostRule(rule, '42', 'someone', undefined)).toEqual({});
    expect(withRepostRule(rule, '7', 'other', undefined)).toEqual(rule);
  });
});

describe('withPersonRule and withoutPerson', () => {
  it('stores posts, reposts and quotes independently per account id', () => {
    let people = withPersonRule({}, '42', 'someone', 'posts', 'collapse');
    people = withPersonRule(people, '42', 'someone', 'reposts', 'hide');
    people = withPersonRule(people, '42', 'renamed', 'quotes', 'show');
    expect(people).toEqual({
      '42': { handle: 'renamed', posts: 'collapse', reposts: 'hide', quotes: 'show' },
    });
    expect(countRules(people)).toBe(3);

    // Clearing one rule leaves the others intact.
    people = withPersonRule(people, '42', 'renamed', 'reposts', undefined);
    expect(people).toEqual({
      '42': { handle: 'renamed', posts: 'collapse', quotes: 'show' },
    });
    expect(countRules(people)).toBe(2);

    // Clearing the rest drops the account.
    people = withPersonRule(people, '42', 'renamed', 'posts', undefined);
    people = withPersonRule(people, '42', 'renamed', 'quotes', undefined);
    expect(people).toEqual({});
    expect(countRules(people)).toBe(0);
  });

  it('removes every rule for an account with withoutPerson', () => {
    let people = withPersonRule({}, '42', 'someone', 'posts', 'hide');
    people = withPersonRule(people, '42', 'someone', 'quotes', 'collapse');
    people = withPersonRule(people, '99', 'other', 'reposts', 'hide');
    expect(withoutPerson(people, '42')).toEqual({ '99': { handle: 'other', reposts: 'hide' } });
    expect(withoutPerson(people, '7')).toBe(people);
  });
});

describe('validPeople', () => {
  it('loads old stored data that only has reposts, alongside posts and quotes', () => {
    const raw = {
      '10': { handle: 'legacy', reposts: 'collapse' },
      '20': { handle: 'quiet', posts: 'hide', quotes: 'collapse' },
      '30': { handle: 'mixed', posts: 'show', reposts: 'label', quotes: 'show' },
      '40': { handle: 'onlyBad', posts: 'label', reposts: 'nope' },
      abc: { handle: 'badId', posts: 'collapse' },
      '50': { handle: 123, posts: 'collapse' },
    };
    expect(validPeople(raw)).toEqual({
      '10': { handle: 'legacy', reposts: 'collapse' },
      '20': { handle: 'quiet', posts: 'hide', quotes: 'collapse' },
      '30': { handle: 'mixed', quotes: 'show' },
    });
  });

  it('round-trips all three rules through export and import', () => {
    const people = {
      '12': {
        handle: 'someone',
        posts: 'collapse' as const,
        reposts: 'hide' as const,
        quotes: 'show' as const,
      },
    };
    const text = exportSettings({ settings: {}, people, archives: [], menus: {} }, '1.2.0');
    expect(parseImport(text, []).people).toEqual(people);
  });
});

describe('updatePeople across two tabs', () => {
  it('merges rules from two writers that start from the same snapshot', async () => {
    (chrome.storage.local as unknown as { clear(): void }).clear();
    const initial = { '1': { handle: 'Alice', reposts: 'show' as const } };
    await chrome.storage.local.set({ people: initial });

    // Load two independent module instances (simulating two tabs before onChanged arrives).
    vi.resetModules();
    const tabA = await import('../src/core/people.ts');
    await tabA.loadPeople();

    vi.resetModules();
    const tabB = await import('../src/core/people.ts');
    await tabB.loadPeople();

    expect(tabA.getPeople()).toEqual(initial);
    expect(tabB.getPeople()).toEqual(initial);

    // Tab A sets Alice's posts to hide; Tab B still holds the old snapshot and sets quotes.
    await tabA.updatePeople((c) => tabA.withPersonRule(c, '1', 'Alice', 'posts', 'hide'));
    expect(tabB.getPeople()).toEqual(initial);
    await tabB.updatePeople((c) => tabB.withPersonRule(c, '1', 'Alice', 'quotes', 'collapse'));

    const stored = (await chrome.storage.local.get('people')).people;
    const expected = {
      '1': { handle: 'Alice', reposts: 'show', posts: 'hide', quotes: 'collapse' },
    };
    expect(stored).toEqual(expected);
    expect(tabB.getPeople()).toEqual(expected);
  });
});
