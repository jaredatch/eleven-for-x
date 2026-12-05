import type { Treatment } from './collapse.ts';

/**
 * What the reader has decided about one account, kept on this device only (storage.local) and
 * keyed by X account id, since handles change. Nothing here touches X's own mute, block or
 * follow.
 */
export interface Person {
  /** The handle when the rule was made, for display. */
  handle: string;
  /** How to treat this account's reposts, whatever the Reposts setting says. */
  reposts?: Treatment;
}

export type People = Record<string, Person>;

const KEY = 'people';

let people: People = {};
const listeners = new Set<() => void>();

export const getPeople = () => people;

/** Sets or clears (`undefined`) how one account's reposts are treated. */
export function withRepostRule(
  current: People,
  id: string,
  handle: string,
  reposts: Treatment | undefined,
): People {
  const { [id]: _, ...rest } = current;
  return reposts ? { ...rest, [id]: { handle, reposts } } : rest;
}

/** Keeps what is well-formed from stored or imported data. */
export function validPeople(data: unknown): People {
  const valid: People = {};
  if (!data || typeof data !== 'object') return valid;
  for (const [id, person] of Object.entries(data as Record<string, Partial<Person> | null>)) {
    const { handle, reposts } = person ?? {};
    if (!/^\d+$/.test(id) || typeof handle !== 'string') continue;
    if (reposts === 'show' || reposts === 'collapse' || reposts === 'hide') {
      valid[id] = { handle, reposts };
    }
  }
  return valid;
}

function changed(next: People) {
  people = next;
  for (const listener of listeners) listener();
}

export async function loadPeople(): Promise<People> {
  const data = await chrome.storage.local.get(KEY);
  people = validPeople(data[KEY]);
  chrome.storage.onChanged.addListener((changes, area) => {
    // Other tabs' edits. Our own come back identical and change nothing.
    if (area !== 'local' || !(KEY in changes)) return;
    const next = validPeople(changes[KEY]?.newValue);
    if (JSON.stringify(next) !== JSON.stringify(people)) changed(next);
  });
  return people;
}

/** Applies a change in this tab right away and saves it. */
export function updatePeople(change: (current: People) => People) {
  changed(change(people));
  chrome.storage.local
    .set({ [KEY]: people })
    .catch((error) => console.error('[eleven] could not save people', error));
}

export function onPeopleChanged(callback: () => void) {
  listeners.add(callback);
  return () => listeners.delete(callback);
}
