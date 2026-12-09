import { describe, expect, it } from 'vitest';
import {
  type Answers,
  arriving,
  isSetUp,
  isSetupPending,
  markSetUp,
  markSetupPending,
  needsReload,
  parts,
  read,
  summary,
  untouched,
  write,
} from '../src/core/onboarding.ts';
import { resolve, type StoredSettings } from '../src/core/settings.ts';
import { features } from '../src/features/index.ts';

const byId = new Map(features.map((feature) => [feature.id, feature]));
const answers = (stored: StoredSettings = {}) => read(resolve(stored, features));
/** Applies `change` to the answers `stored` gives, the way the sheet does at Finish. */
const answer = (stored: StoredSettings, change: (draft: Answers) => void) => {
  const before = answers(stored);
  const after = structuredClone(before);
  change(after);
  return write(stored, resolve(stored, features), before, after, features);
};

describe('the set-up questions', () => {
  it('only name options that exist, each a toggle that hides something', () => {
    for (const part of parts) {
      for (const key of part.options) {
        const option = byId.get(part.feature)?.options?.[key];
        expect(option?.type, `${part.feature}.${key}`).toBe('toggle');
      }
    }
    expect(new Set(parts.map((part) => part.id)).size).toBe(parts.length);
  });

  it('read a new install as Eleven ships it', () => {
    const fresh = answers();
    expect(fresh.room).toBe('standard');
    expect(fresh.home).toBe('forYou');
    expect(fresh.filters).toBe(true);
    expect(fresh.reposts).toBe(false);
    expect(fresh.strays).toBe(false);
    // Which parts a new install hides is each feature's own default: a few that are settled.
    expect(fresh.shown).toMatchObject({ grok: false, explore: false, chat: true, news: true });
  });

  it('write nothing when no answer changed', () => {
    const tuned: StoredSettings = {
      features: {
        grok: { opts: { posts: false } },
        layout: { opts: { width: 820 } },
        bots: { on: false },
      },
    };
    expect(answer({}, () => {})).toEqual({});
    expect(answer(tuned, () => {})).toEqual(tuned);
  });
});

describe('what shows', () => {
  it('brings Grok back everywhere, and hides it everywhere', () => {
    const shown = answer({}, (draft) => {
      draft.shown.grok = true;
    });
    expect(Object.values(resolve(shown, features).features.grok?.options ?? {})).toEqual(
      Array(5).fill(false),
    );
    // Shown in some places counts as shown; unselecting it hides it in all of them.
    const partly: StoredSettings = { features: { grok: { opts: { posts: false } } } };
    expect(answers(partly).shown.grok).toBe(true);
    const hidden = answer(partly, (draft) => {
      draft.shown.grok = false;
    });
    expect(hidden).toEqual({ features: {} });
  });

  it('touches only the parts whose answer changed', () => {
    const next = answer({ features: { menu: { opts: { chat: true } } } }, (draft) => {
      draft.shown.explore = true;
      draft.shown.news = false;
    });
    expect(next.features).toEqual({
      menu: { opts: { chat: true, explore: false } },
      suggestions: { opts: { news: true } },
    });
  });
});

describe('room', () => {
  it('sets each layout, and reads it back', () => {
    for (const room of ['wider', 'none', 'standard'] as const) {
      // Standard is where a new install starts, so come to it from somewhere else.
      const start =
        room === 'standard'
          ? answer({}, (draft) => {
              draft.room = 'none';
            })
          : {};
      const next = answer(start, (draft) => {
        draft.room = room;
      });
      expect(answers(next).room).toBe(room);
    }
    const none = resolve(
      answer({}, (draft) => {
        draft.room = 'none';
      }),
      features,
    );
    expect(none.features.layout?.options).toMatchObject({ sidebar: 'hide', width: 740 });
    expect(none.features.menu?.options.column).toBe('icons');
  });

  it('leaves a full-width menu alone, and a hand-set layout unanswered', () => {
    const wide: StoredSettings = { features: { menu: { opts: { column: 'default' } } } };
    expect(answers(wide).room).toBe('standard');
    const next = answer(wide, (draft) => {
      draft.room = 'wider';
    });
    expect(resolve(next, features).features.menu?.options.column).toBe('default');

    const custom: StoredSettings = { features: { layout: { opts: { width: 820 } } } };
    expect(answers(custom).room).toBeUndefined();
  });
});

describe('where Home opens', () => {
  it('opens on Following in either order', () => {
    const popular = answer({}, (draft) => {
      draft.home = 'following';
    });
    expect(popular.features?.following).toEqual({ opts: { open: true } });
    const recent = answer({}, (draft) => {
      draft.home = 'recent';
    });
    expect(recent.features?.following).toEqual({ opts: { open: true, sort: 'recent' } });
    expect(answers(recent).home).toBe('recent');
  });

  it('goes back to For you without changing the order Catch-up needs', () => {
    const recent: StoredSettings = {
      features: { following: { opts: { open: true, sort: 'recent' } } },
    };
    const next = answer(recent, (draft) => {
      draft.home = 'forYou';
    });
    expect(next.features?.following).toEqual({ opts: { sort: 'recent' } });
  });

  it('asks for a reload only when the order of Following changes', () => {
    const settings = (stored: StoredSettings) => resolve(stored, features);
    const following = answer({}, (draft) => {
      draft.home = 'following';
    });
    const recent = answer({}, (draft) => {
      draft.home = 'recent';
    });
    expect(needsReload(settings({}), settings(following))).toBe(false);
    expect(needsReload(settings({}), settings(recent))).toBe(true);
    expect(needsReload(settings(recent), settings(following))).toBe(true);
  });
});

describe('noise', () => {
  it('turns both filters off and on together', () => {
    const off = answer({}, (draft) => {
      draft.filters = false;
    });
    expect(off.features).toEqual({ bots: { on: false }, 'reply-triage': { on: false } });
    expect(answers(off).filters).toBe(false);
    expect(
      answer(off, (draft) => {
        draft.filters = true;
      }),
    ).toEqual({ features: {} });
  });

  it('collapses reposts and stray replies, never hides them', () => {
    const next = answer({}, (draft) => {
      draft.reposts = true;
      draft.strays = true;
    });
    const settings = resolve(next, features);
    expect(settings.features.reposts).toMatchObject({ on: true, options: { reposts: 'collapse' } });
    expect(settings.features['stray-replies']).toMatchObject({
      on: true,
      options: { replies: 'collapse' },
    });
    // Reposts switched on while set to Show: the answer has to mean something.
    const shown: StoredSettings = { features: { reposts: { opts: { reposts: 'show' } } } };
    expect(answers(shown).reposts).toBe(false);
    const fixed = resolve(
      answer(shown, (draft) => {
        draft.reposts = true;
      }),
      features,
    );
    expect(fixed.features.reposts?.options.reposts).toBe('collapse');
  });

  it('keeps a chosen Hide when a filter is switched back on', () => {
    const hide: StoredSettings = {
      features: { reposts: { on: true, opts: { reposts: 'hide' } } },
    };
    const off = answer(hide, (draft) => {
      draft.reposts = false;
    });
    const on = answer(off, (draft) => {
      draft.reposts = true;
    });
    expect(resolve(on, features).features.reposts?.options.reposts).toBe('hide');
  });
});

describe('the last screen', () => {
  it('lists what changed in a few words, several parts as one', () => {
    const before = answers();
    const after = structuredClone(before);
    expect(summary(before, after)).toEqual([]);
    after.shown.grok = true;
    expect(summary(before, after)).toEqual(['Grok shown']);
    after.shown.chat = false;
    after.room = 'wider';
    after.home = 'recent';
    after.filters = false;
    after.reposts = true;
    after.strays = true;
    expect(summary(before, after)).toEqual([
      '2 menu and sidebar changes',
      'Wider posts',
      'Following, newest first',
      'Bot folding off',
      'Reposts fold',
      'Replies to strangers fold',
    ]);
  });
});

describe('when the sheet opens by itself', () => {
  it('only on settings nobody has touched', () => {
    expect(untouched({})).toBe(true);
    expect(untouched({ features: {} })).toBe(true);
    expect(untouched({ disabled: true })).toBe(false);
    expect(untouched({ features: { bots: { on: false } } })).toBe(false);
  });

  it('opens on the old client only, and shows the settings on the welcome page otherwise', async () => {
    // X's new client: Eleven is off, and nothing is marked, so a later page can still ask.
    expect(await arriving(true, 'new', {})).toBe('settings');
    expect(await arriving(false, 'new', {})).toBe('nothing');
    expect(await isSetUp()).toBe(false);
    expect(await arriving(true, 'old', {})).toBe('sheet');
    expect(await arriving(false, 'old', {})).toBe('sheet');
    expect(await isSetUp()).toBe(false);
  });

  it('is pending from the install until it has been shown, and stays shown', async () => {
    expect(await isSetupPending()).toBe(false);
    expect(await isSetUp()).toBe(false);
    await markSetupPending();
    expect(await isSetupPending()).toBe(true);
    await markSetUp();
    expect(await isSetupPending()).toBe(false);
    expect(await isSetUp()).toBe(true);
    // Been through it on another browser: not asked again here.
    expect(await arriving(true, 'old', {})).toBe('settings');
    expect(await arriving(false, 'old', {})).toBe('nothing');
  });
});

describe('settings that came from somewhere else', () => {
  it('count as set up, so the sheet never opens over them', async () => {
    chrome.storage.sync.clear();
    chrome.storage.local.clear();
    await markSetupPending();
    const synced: StoredSettings = { features: { bots: { on: false } } };
    expect(await arriving(false, 'old', synced)).toBe('nothing');
    expect(await isSetupPending()).toBe(false);
    expect(await isSetUp()).toBe(true);
  });
});
