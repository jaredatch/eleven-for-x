import type { Treatment } from './collapse.ts';

/** How to treat one account's reposts or quote posts, overriding the feature's setting. */
export type OverrideTreatment = Exclude<Treatment, 'label'>;
/** How to quiet one account's own posts: Default leaves them alone, so only Collapse or Hide. */
export type PostTreatment = Exclude<OverrideTreatment, 'show'>;

export type PersonRule = 'posts' | 'reposts' | 'quotes';
export type PersonRuleValue<K extends PersonRule> = K extends 'posts'
  ? PostTreatment
  : OverrideTreatment;

/**
 * What the reader has decided about one account, kept on this device only (storage.local) and
 * keyed by X account id, since handles change. Nothing here touches X's own mute, block or
 * follow.
 */
export interface Person {
  /** The handle when the rule was made, for display. */
  handle: string;
  /** How to treat posts this account wrote. */
  posts?: PostTreatment;
  /** How to treat this account's reposts, whatever the Reposts setting says. */
  reposts?: OverrideTreatment;
  /** How to treat this account's quote posts, whatever the Quote posts setting says. */
  quotes?: OverrideTreatment;
}

export type People = Record<string, Person>;

const KEY = 'people';

let people: People = {};
const listeners = new Set<() => void>();

export const getPeople = () => people;

export const hasAnyRule = (person: Pick<Person, PersonRule>): boolean =>
  Boolean(person.posts || person.reposts || person.quotes);

/** Total number of individual rules set across all accounts. */
export function countRules(current: People): number {
  let n = 0;
  for (const person of Object.values(current)) {
    if (person.posts) n++;
    if (person.reposts) n++;
    if (person.quotes) n++;
  }
  return n;
}

/** Sets or clears (`undefined`) one rule for an account, dropping the account when none remain. */
export function withPersonRule<K extends PersonRule>(
  current: People,
  id: string,
  handle: string,
  kind: K,
  value: PersonRuleValue<K> | undefined,
): People {
  const existing = current[id];
  const next: Person = { ...existing, handle };
  if (value === undefined) delete next[kind];
  else (next as Record<PersonRule, unknown>)[kind] = value;
  const { [id]: _, ...rest } = current;
  return hasAnyRule(next) ? { ...rest, [id]: next } : rest;
}

/** Removes every rule for one account. */
export function withoutPerson(current: People, id: string): People {
  if (!(id in current)) return current;
  const { [id]: _, ...rest } = current;
  return rest;
}

/** Sets or clears (`undefined`) how one account's reposts are treated. */
export function withRepostRule(
  current: People,
  id: string,
  handle: string,
  reposts: OverrideTreatment | undefined,
): People {
  return withPersonRule(current, id, handle, 'reposts', reposts);
}

const isOverride = (value: unknown): value is OverrideTreatment =>
  value === 'show' || value === 'collapse' || value === 'hide';

const isPost = (value: unknown): value is PostTreatment => value === 'collapse' || value === 'hide';

/** Keeps what is well-formed from stored or imported data. */
export function validPeople(data: unknown): People {
  const valid: People = {};
  if (!data || typeof data !== 'object') return valid;
  for (const [id, person] of Object.entries(data as Record<string, Partial<Person> | null>)) {
    const { handle, posts, reposts, quotes } = person ?? {};
    if (!/^\d+$/.test(id) || typeof handle !== 'string') continue;
    const entry: Person = { handle };
    if (isPost(posts)) entry.posts = posts;
    if (isOverride(reposts)) entry.reposts = reposts;
    if (isOverride(quotes)) entry.quotes = quotes;
    if (hasAnyRule(entry)) valid[id] = entry;
  }
  return valid;
}

function changed(next: People) {
  people = next;
  for (const listener of listeners) listener();
}

let inFlight = 0;
let ticket = 0;
let queue: Promise<void> = Promise.resolve();

export async function loadPeople(): Promise<People> {
  const data = await chrome.storage.local.get(KEY);
  people = validPeople(data[KEY]);
  chrome.storage.onChanged.addListener((changes, area) => {
    // Other tabs' edits. Ignored while this tab has a queued write that will read and merge
    // storage itself; our own echoes come back identical and change nothing.
    if (area !== 'local' || !(KEY in changes) || inFlight > 0) return;
    const next = validPeople(changes[KEY]?.newValue);
    if (JSON.stringify(next) !== JSON.stringify(people)) changed(next);
  });
  return people;
}

/**
 * Applies a change in this tab right away, then persists it against what storage currently holds
 * (read, change, write, serialized within this tab) so concurrent edits from another tab are not
 * overwritten from a stale cache.
 */
export function updatePeople(change: (current: People) => People): Promise<void> {
  const mine = ++ticket;
  inFlight++;
  changed(validPeople(change(people)));
  const save = async () => {
    try {
      const data = await chrome.storage.local.get(KEY);
      const next = validPeople(change(validPeople(data[KEY])));
      await chrome.storage.local.set({ [KEY]: next });
      if (mine === ticket && JSON.stringify(next) !== JSON.stringify(people)) changed(next);
    } finally {
      inFlight--;
    }
  };
  queue = queue.then(save, save).catch((error) => {
    console.error('[eleven] could not save people', error);
  });
  return queue;
}

export function onPeopleChanged(callback: () => void) {
  listeners.add(callback);
  return () => listeners.delete(callback);
}
