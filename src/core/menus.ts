/**
 * The reader's own arrangement of two of X's menus: a post's ⋯ menu and its Share menu. Which
 * rows are hidden and what order they come in, kept on this device (storage.local) and carried
 * by Export/Import/Reset. `src/features/post-menus/` applies it; the settings edit it.
 *
 * X's rows are told apart without their text (X is localized): by `data-testid` where a row has
 * one, by where a link row leads, and otherwise by how its icon's path starts. Captured from
 * the live menus on 2026-11-18; a row not listed here is left exactly where X put it.
 */
export type MenuId = 'post' | 'share';

export interface MenuRow {
  id: string;
  /** What the settings call it. */
  label: string;
  /** Optional short note shown under the label in the settings editor. */
  note?: string;
  testid?: string;
  /** A link row's address. */
  href?: RegExp;
  /** How one of the row's icon paths starts. */
  icon?: string;
  /** Which row with that icon it is, when two share one (0 = first). */
  nth?: number;
  /** A row Eleven added: its `data-eleven-markdown` or `data-eleven-people` value. */
  eleven?: string;
}

/** The mute icon, shared by "Mute" (the account) and "Mute this conversation". */
const MUTE = 'M16 22h-2.35l-.275-.219';

/** Each menu's rows, in the order X shows them. */
export const menuRows: Record<MenuId, readonly MenuRow[]> = {
  post: [
    { id: 'notInterested', label: 'Not interested in this post', icon: 'M12 13.6c1.64-.013' },
    { id: 'follow', label: 'Follow / Unfollow', icon: 'M10 4c-1.105 0-2 .9-2 2s.895 2 2 2' },
    { id: 'subscribe', label: 'Subscribe', testid: 'subscribe' },
    { id: 'delete', label: 'Delete', icon: 'M16 6V4.5C16 3.12 14.88 2' },
    { id: 'boost', label: 'Boost', icon: 'M9.207 16.207l-5.25 5.25' },
    { id: 'pin', label: 'Pin to your profile', testid: 'pin' },
    { id: 'highlight', label: 'Add/remove from Highlights', testid: 'highlight' },
    { id: 'lists', label: 'Add/remove from Lists', href: /^\/i\/lists\/add_member/ },
    { id: 'disclosure', label: 'Add/remove content disclosure', icon: 'M13.5 8.5c0 .83-.67 1.5' },
    { id: 'whoCanReply', label: 'Change who can reply', icon: 'M1.751 10c0-4.42 3.584-8' },
    { id: 'mute', label: 'Mute', icon: MUTE, nth: 0 },
    { id: 'muteConversation', label: 'Mute this conversation', icon: MUTE, nth: 1 },
    { id: 'block', label: 'Block', testid: 'block' },
    { id: 'activity', label: 'View post activity', testid: 'tweetEngagements' },
    { id: 'embed', label: 'Embed post', icon: 'M15.24 4.31l-4.55 15.93' },
    { id: 'analytics', label: 'View post analytics', testid: 'analytics' },
    { id: 'report', label: 'Report post', testid: 'report' },
    { id: 'hiddenReplies', label: 'View hidden replies', href: /\/status\/\d+\/hidden$/ },
    { id: 'communityNote', label: 'Request Community Note', href: /^\/i\/communitynotes\// },
    {
      id: 'personRules',
      label: 'Rules for @handle',
      note: 'Only on other people’s posts',
      eleven: 'rules',
    },
  ],
  share: [
    { id: 'chat', label: 'Send via Chat', icon: 'M12 4c-4.418 0-8 3.582-8 8' },
    { id: 'copyLink', label: 'Copy link', icon: 'M18.36 5.64c-1.95-1.96' },
    { id: 'bookmarkFolder', label: 'Bookmark to Folder', icon: 'M18 3V0h2v3h3v2h-3v3h-2V5' },
    { id: 'markdownCopy', label: 'Copy as Markdown', eleven: 'copy' },
    { id: 'markdownSave', label: 'Save as Markdown', eleven: 'save' },
    {
      id: 'markdownCopyReplies',
      label: 'Copy with replies as Markdown',
      note: 'Only on a post’s own page',
      eleven: 'copy-replies',
    },
    {
      id: 'markdownSaveReplies',
      label: 'Save with replies as Markdown',
      note: 'Only on a post’s own page',
      eleven: 'save-replies',
    },
  ],
};

export const menuIds = Object.keys(menuRows) as MenuId[];

export interface MenuPrefs {
  /** Row ids in the reader's order. Absent: X's own order, and nothing is moved. */
  order?: readonly string[];
  /** Row ids the reader hid. */
  hidden?: readonly string[];
}

export type Menus = Partial<Record<MenuId, MenuPrefs>>;

/** What Eleven reads off one of a menu's rows. */
export interface RowFacts {
  testid?: string | null;
  href?: string | null;
  /** The `d` of each path in the row's icon. */
  paths: readonly string[];
  /** `data-eleven-markdown` or `data-eleven-people`, on a row Eleven added. */
  eleven?: string | null;
}

/**
 * Which known row each of a menu's rows is, in the menu's own order; `undefined` for a row
 * Eleven doesn't know.
 */
export function identify(menu: MenuId, rows: readonly RowFacts[]): (string | undefined)[] {
  const seen = new Map<string, number>();
  // On the reader's own post there is no account to mute or block, so a lone mute row is the
  // conversation's.
  const own = !rows.some((row) => row.testid === 'block');
  const mutes = rows.filter((row) => row.paths.some((d) => d.startsWith(MUTE))).length;
  return rows.map((row) => {
    if (row.eleven != null) return menuRows[menu].find((known) => known.eleven === row.eleven)?.id;
    const icon = menuRows[menu].find(
      (known) => known.icon && row.paths.some((d) => d.startsWith(known.icon as string)),
    )?.icon;
    const at = icon ? (seen.get(icon) ?? 0) : 0;
    if (icon) seen.set(icon, at + 1);
    const nth = icon === MUTE && mutes === 1 && own ? 1 : at;
    return menuRows[menu].find((known) => {
      if (known.testid) return row.testid === known.testid;
      if (known.href) return !!row.href && known.href.test(row.href);
      return !!known.icon && known.icon === icon && (known.nth ?? 0) === nth;
    })?.id;
  });
}

/** A menu's known row ids in the reader's order; rows the reader never placed come last. */
export function orderOf(menu: MenuId, prefs: MenuPrefs | undefined): string[] {
  const all = menuRows[menu].map((row) => row.id);
  const placed = (prefs?.order ?? []).filter((id) => all.includes(id));
  return [...placed, ...all.filter((id) => !placed.includes(id))];
}

/**
 * How to lay out a menu whose rows are `ids` (from `identify`): the rows' indexes in the order
 * to show them, and the indexes to hide. Known rows trade places among themselves in the
 * reader's order; a row Eleven doesn't know keeps its place. Without an order nothing moves.
 */
export function arrange(
  menu: MenuId,
  ids: readonly (string | undefined)[],
  prefs: MenuPrefs | undefined,
): { order: number[]; hidden: number[] } {
  const hide = new Set(prefs?.hidden ?? []);
  const hidden = ids.flatMap((id, i) => (id && hide.has(id) ? [i] : []));
  const order = ids.map((_, i) => i);
  if (!prefs?.order) return { order, hidden };
  const rank = orderOf(menu, prefs);
  const known = order.filter((i) => ids[i] !== undefined);
  const sorted = [...known].sort(
    (a, b) => rank.indexOf(ids[a] as string) - rank.indexOf(ids[b] as string) || a - b,
  );
  known.forEach((slot, n) => {
    order[slot] = sorted[n] as number;
  });
  return { order, hidden };
}

const KEY = 'menus';

let menus: Menus = {};
const listeners = new Set<() => void>();

export const getMenus = () => menus;

/** Whether the reader changed anything about a menu. */
export const isCustom = (prefs: MenuPrefs | undefined) => !!prefs?.order || !!prefs?.hidden?.length;

/** Keeps what is well-formed from stored or imported data. */
export function validMenus(data: unknown): Menus {
  const valid: Menus = {};
  if (!data || typeof data !== 'object') return valid;
  for (const menu of menuIds) {
    const prefs = (data as Record<string, Partial<MenuPrefs> | null>)[menu];
    const known = new Set(menuRows[menu].map((row) => row.id));
    const list = (value: unknown) =>
      Array.isArray(value)
        ? [...new Set(value.filter((id): id is string => typeof id === 'string' && known.has(id)))]
        : undefined;
    const order = list(prefs?.order);
    const hidden = list(prefs?.hidden);
    const next: MenuPrefs = {
      ...(order?.length ? { order } : {}),
      ...(hidden?.length ? { hidden } : {}),
    };
    if (isCustom(next)) valid[menu] = next;
  }
  return valid;
}

function changed(next: Menus) {
  menus = next;
  for (const listener of listeners) listener();
}

export async function loadMenus(): Promise<void> {
  const data = await chrome.storage.local.get(KEY);
  menus = validMenus(data[KEY]);
  chrome.storage.onChanged.addListener((changes, area) => {
    // Other tabs' edits. Our own come back identical and change nothing.
    if (area !== 'local' || !(KEY in changes)) return;
    const next = validMenus(changes[KEY]?.newValue);
    if (JSON.stringify(next) !== JSON.stringify(menus)) changed(next);
  });
}

/** Applies a change in this tab right away and saves it. */
export function updateMenus(change: (current: Menus) => Menus) {
  changed(validMenus(change(menus)));
  chrome.storage.local
    .set({ [KEY]: menus })
    .catch((error) => console.error('[eleven] could not save menus', error));
}

export function onMenusChanged(callback: () => void) {
  listeners.add(callback);
  return () => listeners.delete(callback);
}
