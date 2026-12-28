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
    const text = exportSettings(
      { settings: {}, people, archives: [], menus: {}, words: [] },
      '1.2.0',
    );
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

  it('reconciles with storage when another tab fires onChanged during a pending write', async () => {
    const store = chrome.storage.local;
    (store as unknown as { clear(): void }).clear();
    const realSet = store.set;
    const onChangedListeners: ((
      changes: Record<string, chrome.storage.StorageChange>,
      area: string,
    ) => void)[] = [];
    const addSpy = vi
      .spyOn(chrome.storage.onChanged, 'addListener')
      .mockImplementation((cb) => onChangedListeners.push(cb as never));

    try {
      vi.resetModules();
      const tabA = await import('../src/core/people.ts');
      await tabA.loadPeople();

      const notifications: Record<string, unknown>[] = [];
      tabA.onPeopleChanged(() => notifications.push(structuredClone(tabA.getPeople())));

      // Delay Tab A's storage.set promise after writing Alice to the backing store.
      let releaseSet!: () => void;
      const setStarted = new Promise<void>((resolve) => {
        store.set = vi.fn(async (items: Record<string, unknown>) => {
          await realSet(items);
          resolve();
          await new Promise<void>((done) => {
            releaseSet = done;
          });
        }) as typeof store.set;
      });

      const writeA = tabA.updatePeople((c) =>
        tabA.withPersonRule(c, '1', 'Alice', 'posts', 'hide'),
      );
      await setStarted;

      // While Tab A's set() promise is still pending, Tab B writes Bob and delivers onChanged to A.
      store.set = realSet;
      const both = {
        '1': { handle: 'Alice', posts: 'hide' as const },
        '2': { handle: 'Bob', quotes: 'collapse' as const },
      };
      await store.set({ people: both });
      for (const listener of onChangedListeners) {
        listener({ people: { newValue: both } }, 'local');
      }

      // Now let Tab A's write promise resolve: reconciliation must pick up Bob and notify listeners.
      releaseSet();
      await writeA;

      expect(tabA.getPeople()).toEqual(both);
      expect(notifications.at(-1)).toEqual(both);
    } finally {
      store.set = realSet;
      addSpy.mockRestore();
    }
  });

  it('reconciles back to storage when a write fails so optimistic edits do not stick', async () => {
    const store = chrome.storage.local;
    (store as unknown as { clear(): void }).clear();
    const saved = { '1': { handle: 'Alice', posts: 'hide' as const } };
    await store.set({ people: saved });

    vi.resetModules();
    const tab = await import('../src/core/people.ts');
    await tab.loadPeople();

    const realSet = store.set;
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const snapshots: Record<string, unknown>[] = [];
    tab.onPeopleChanged(() => snapshots.push(structuredClone(tab.getPeople())));
    store.set = vi.fn(async () => {
      throw new Error('quota exceeded');
    }) as typeof store.set;

    try {
      await tab.updatePeople(() => ({}));
      expect(tab.getPeople()).toEqual(saved);
      expect(snapshots).toEqual([{}, saved]);
    } finally {
      store.set = realSet;
      errorSpy.mockRestore();
    }
  });
});
