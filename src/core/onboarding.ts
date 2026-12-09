import type { Feature } from './feature.ts';
import { type Settings, type StoredSettings, withFeatureOn, withOption } from './settings.ts';

/**
 * The set-up sheet's questions (src/ui/onboarding/), as what each answer reads from the settings
 * and what it writes to them. The sheet stores no answers: an answer is the settings seen
 * another way, so running it again starts from how things are now, and a question the reader
 * leaves alone writes nothing. It only ever collapses posts: hiding them stays a choice made on
 * the Filters page, where the note about pacing is.
 */

/** Something of X's the first question lists: shown, or hidden by one or more toggles. */
export interface Part {
  id: string;
  label: string;
  group: 'menu' | 'sidebar';
  feature: string;
  /** Toggles that hide it. It counts as shown unless every one of them is on. */
  options: readonly string[];
}

const menu = (id: string, label: string): Part => ({
  id,
  label,
  group: 'menu',
  feature: 'menu',
  options: [id],
});
const sidebar = (id: string, label: string): Part => ({
  id,
  label,
  group: 'sidebar',
  feature: 'suggestions',
  options: [id],
});

export const parts: readonly Part[] = [
  {
    id: 'grok',
    label: 'Grok',
    group: 'menu',
    feature: 'grok',
    options: ['nav', 'posts', 'cards', 'compose', 'search'],
  },
  menu('explore', 'Explore'),
  menu('chat', 'Chat'),
  menu('premium', 'Premium'),
  menu('money', 'Money'),
  menu('creatorStudio', 'Creator Studio'),
  menu('articles', 'Articles'),
  menu('calls', 'Calls'),
  menu('history', 'History'),
  sidebar('news', 'Today’s News'),
  sidebar('trends', 'What’s happening'),
  sidebar('whoToFollow', 'Who to follow'),
  sidebar('live', 'Live on X'),
];

export type Room = 'standard' | 'wider' | 'none';
export type Home = 'forYou' | 'following' | 'recent';

export interface Answers {
  /** By `parts` id: whether it shows. */
  shown: Record<string, boolean>;
  /** Undefined when the layout is none of the three (set by hand in the settings). */
  room: Room | undefined;
  home: Home;
  /** Flagged accounts and replies that look automated collapse (`bots` and `reply-triage`). */
  filters: boolean;
  reposts: boolean;
  strays: boolean;
}

/** Content widths the two roomier layouts set. */
const WIDER = 700;
const WIDEST = 740;

export function read(settings: Settings): Answers {
  const value = (feature: string, key: string) => settings.features[feature]?.options[key];
  const on = (feature: string) => settings.features[feature]?.on === true;

  const shown: Record<string, boolean> = {};
  for (const part of parts) {
    shown[part.id] = !part.options.every((key) => value(part.feature, key) === true);
  }

  const width = value('layout', 'width');
  const hidden = value('layout', 'sidebar') === 'hide';
  const slim = value('layout', 'sidebarWidth') === 'condensed';
  const icons = value('menu', 'column') === 'icons';
  let room: Room | undefined;
  if (!hidden && !icons && !slim && width === 600) room = 'standard';
  else if (!hidden && !icons && slim && width === WIDER) room = 'wider';
  else if (hidden && icons && width === WIDEST) room = 'none';

  return {
    shown,
    room,
    home: !value('following', 'open')
      ? 'forYou'
      : value('following', 'sort') === 'recent'
        ? 'recent'
        : 'following',
    filters: on('bots') || on('reply-triage'),
    reposts: on('reposts') && value('reposts', 'reposts') !== 'show',
    strays: on('stray-replies'),
  };
}

/**
 * `stored` with every answer that differs between `before` and `after` written to it. An answer
 * the reader didn't change leaves its settings exactly as they were, hand-tuned or not.
 */
export function write(
  stored: StoredSettings,
  settings: Settings,
  before: Answers,
  after: Answers,
  features: readonly Feature[],
): StoredSettings {
  const feature = (id: string) => {
    const found = features.find((f) => f.id === id);
    if (!found) throw new Error(`Eleven: no feature "${id}"`);
    return found;
  };
  let next = stored;
  const option = (id: string, key: string, value: boolean | string | number) => {
    next = withOption(next, feature(id), key, value);
  };
  const turn = (id: string, on: boolean) => {
    next = withFeatureOn(next, feature(id), on);
  };

  for (const part of parts) {
    if (after.shown[part.id] === before.shown[part.id]) continue;
    for (const key of part.options) option(part.feature, key, !after.shown[part.id]);
  }

  if (after.room && after.room !== before.room) {
    const none = after.room === 'none';
    option('layout', 'width', none ? WIDEST : after.room === 'wider' ? WIDER : 600);
    option('layout', 'sidebar', none ? 'hide' : 'show');
    option('layout', 'sidebarWidth', after.room === 'wider' ? 'condensed' : 'default');
    // The menu's width is its own setting: only "no sidebar" asks for icons, and only icons are
    // undone by the other two.
    const column = settings.features.menu?.options.column;
    if (none) option('menu', 'column', 'icons');
    else if (column === 'icons') option('menu', 'column', 'condensed');
  }

  if (after.home !== before.home) {
    option('following', 'open', after.home !== 'forYou');
    // For you says nothing about the order of Following, which Catch-up may rely on.
    if (after.home !== 'forYou') option('following', 'sort', after.home);
  }

  if (after.filters !== before.filters) {
    turn('bots', after.filters);
    turn('reply-triage', after.filters);
  }
  if (after.reposts !== before.reposts) {
    turn('reposts', after.reposts);
    if (after.reposts && settings.features.reposts?.options.reposts === 'show') {
      option('reposts', 'reposts', 'collapse');
    }
  }
  if (after.strays !== before.strays) turn('stray-replies', after.strays);

  return next;
}

/** What changed, a few words each, for the last screen. Several parts share one line. */
export function summary(before: Answers, after: Answers): string[] {
  const out: string[] = [];
  const moved = parts.filter((part) => after.shown[part.id] !== before.shown[part.id]);
  const [only] = moved;
  if (moved.length === 1 && only) {
    out.push(`${only.label} ${after.shown[only.id] ? 'shown' : 'hidden'}`);
  } else if (moved.length > 1) {
    out.push(`${moved.length} menu and sidebar changes`);
  }
  if (after.room && after.room !== before.room) {
    out.push({ standard: 'Standard layout', wider: 'Wider posts', none: 'No sidebar' }[after.room]);
  }
  if (after.home !== before.home) {
    out.push(
      {
        forYou: 'Opens on For you',
        following: 'Opens on Following',
        recent: 'Following, newest first',
      }[after.home],
    );
  }
  if (after.filters !== before.filters) {
    out.push(after.filters ? 'Bots and replies fold' : 'Bot folding off');
  }
  if (after.reposts !== before.reposts) {
    out.push(after.reposts ? 'Reposts fold' : 'Reposts shown');
  }
  if (after.strays !== before.strays) {
    out.push(after.strays ? 'Replies to strangers fold' : 'Replies to strangers shown');
  }
  return out;
}

/** The order of Following is asked of X's request, so a change needs the page loaded again. */
export const needsReload = (before: Settings, after: Settings) =>
  before.features.following?.options.sort !== after.features.following?.options.sort;

/** Nothing changed from a new install: the only state the sheet opens on by itself. */
export const untouched = (stored: StoredSettings) =>
  stored.disabled !== true && Object.keys(stored.features ?? {}).length === 0;

/**
 * What a page does about a new install, once it knows which client it is on and has its
 * settings. The sheet opens by itself once, on X's old client, and only on settings nobody has
 * touched: settings synced from another browser, or having been through it there, count as set
 * up. `welcome` is the page the install opened (?eleven=welcome), which shows the settings when
 * there is no sheet to show; any other page stays as it is. On X's new client Eleven is off, so
 * the flag is left for a later page.
 */
export async function arriving(
  welcome: boolean,
  client: 'old' | 'new',
  stored: StoredSettings,
): Promise<'sheet' | 'settings' | 'nothing'> {
  const instead = welcome ? 'settings' : 'nothing';
  if (client === 'new') return instead;
  if ((await isSetUp()) || !untouched(stored)) {
    await markSetUp();
    return instead;
  }
  return 'sheet';
}

// Two flags, neither a setting (Export/Import/Reset leave them alone). `setupPending` in
// storage.local: this install hasn't shown the sheet yet (it waits for a signed-in page on X's
// old client). `setup` in storage.sync: it has been shown somewhere, so a second browser on the
// same account isn't asked again, even when the answers left every default as it was.
const PENDING = 'setupPending';
const DONE = 'setup';

export async function markSetupPending(): Promise<void> {
  await chrome.storage.local.set({ [PENDING]: true });
}

export async function isSetupPending(): Promise<boolean> {
  return (await chrome.storage.local.get(PENDING))[PENDING] === true;
}

export async function isSetUp(): Promise<boolean> {
  return (await chrome.storage.sync.get(DONE))[DONE] === 'done';
}

export async function markSetUp(): Promise<void> {
  await Promise.all([
    chrome.storage.local.set({ [PENDING]: false }),
    chrome.storage.sync.set({ [DONE]: 'done' }),
  ]);
}
