import { known } from './known.ts';
import { snowflakeTime } from './tweets.ts';

/**
 * Facts about an account, read from X's own API responses by the page script: authors of loaded
 * posts, the profile being viewed, and whoever X looked up for a hover card. Eleven never
 * requests this data itself.
 */
export interface UserMeta {
  id: string;
  handle: string;
  /** Account creation time (ms since epoch), when known. */
  createdAt?: number;
  /** How many accounts they follow, and how many follow them, when known. */
  following?: number;
  followers?: number;
  /** They follow the logged-in user. Missing when the response didn't say. */
  followedBy?: boolean;
  /** Where the account says it is, in its own words. Missing when it says nothing. */
  location?: string;
}

/** Lowercase handle → what X has told us. */
const users = new Map<string, UserMeta>();

export function addUsers(batch: UserMeta[]) {
  for (const user of batch) {
    const key = user.handle.toLowerCase();
    // X sends the same account in fuller and thinner shapes: keep whatever is known.
    users.set(key, known({ ...users.get(key) } as UserMeta, user));
  }
}

export function getUser(handle: string): UserMeta | undefined {
  return users.get(handle.toLowerCase());
}

const DAY = 24 * 60 * 60 * 1000;

/**
 * When an account was made, from its id. Since 2016 these are snowflakes like a post's, 18 or 19
 * digits long. Older accounts have short ids that say nothing, and neither does an id whose date
 * can't be right.
 */
export function joinedFromId(id: string, now = Date.now()): number | undefined {
  if (!/^\d{18,19}$/.test(id)) return undefined;
  const joined = snowflakeTime(id);
  return joined > Date.UTC(2015, 0) && joined < now + DAY ? joined : undefined;
}

/** How old an account is, in the unit that reads naturally: "5 days old", "3 weeks old"… */
export function accountAge(createdAt: number, now = Date.now()): string {
  const days = Math.max(0, Math.floor((now - createdAt) / DAY));
  const plural = (n: number, unit: string) => `${n} ${unit}${n === 1 ? '' : 's'} old`;
  if (days < 14) return plural(days, 'day');
  if (days < 60) return plural(Math.floor(days / 7), 'week');
  if (days < 365) return plural(Math.floor(days / 30), 'month');
  return plural(Math.floor(days / 365), 'year');
}

/**
 * Follows far more accounts than follow back: the mark of follow-for-follow and engagement
 * farming. The floor keeps new real users (40 following, 3 followers) out of it. With either
 * count unknown there is nothing to compare.
 */
export function lopsidedFollows(following?: number, followers?: number): boolean {
  if (following === undefined || followers === undefined) return false;
  return following > 1000 && following > followers * 10;
}
