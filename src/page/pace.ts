import type { PacedSurface } from '../core/bridge.ts';

/**
 * Keeps X's infinite scroll from bursting. When Eleven collapses or hides lots of posts, the page
 * gets short, X's "load more" point stays in view, and X fetches page after page: a pattern bot
 * detection flags. Past a few automatic loads in a short window, the page script holds X's next
 * request (never drops or invents one) until the reader asks for more.
 */

const SURFACES = new Map<string, PacedSurface>([
  ['TweetDetail', 'replies'],
  ['HomeTimeline', 'timeline'],
  ['HomeLatestTimeline', 'timeline'],
  ['ListLatestTweetsTimeline', 'timeline'],
  // The new client's lists, and a profile's Replies and Reposts. Its Posts tab holds nothing to
  // filter (only the owner's own), so there is no reason to slow that down.
  ['ListTimeline', 'timeline'],
  ['UserRepliesTimeline', 'timeline'],
  ['UserRepostsTimeline', 'timeline'],
  ['SearchTimeline', 'search'],
  ['SearchByRawQuery', 'search'],
]);

/** Which paced surface an operation loads, if any. The new client ends some names in "Query". */
export function surfaceOf(operation: string | undefined): PacedSurface | undefined {
  if (!operation) return undefined;
  return SURFACES.get(operation) ?? SURFACES.get(operation.replace(/Query$/, ''));
}

/**
 * The Following timeline operation that Catch-up stops at the mark on. Old client only for now;
 * the new client's Following timeline isn't handled by Catch-up yet.
 */
export function isFollowingTimeline(operation: string | undefined): boolean {
  return operation === 'HomeLatestTimeline';
}

/**
 * The post-page replies operation that reply triage's "People you follow" view holds on. Old
 * client only for now, like the view itself.
 */
export function isRepliesDetail(operation: string | undefined): boolean {
  return operation === 'TweetDetail';
}

/**
 * Cursors that load the next page down. Top cursors (X polling for newer posts), gap cursors,
 * and "show more" buttons aren't infinite scroll, so they're never paced.
 */
export function extractBottomCursors(response: unknown): string[] {
  const cursors: string[] = [];
  const stack: unknown[] = [response];
  while (stack.length) {
    const value = stack.pop();
    if (Array.isArray(value)) {
      stack.push(...value);
      continue;
    }
    if (!value || typeof value !== 'object') continue;
    const o = value as Record<string, unknown>;
    const cursorType = o.cursorType ?? o.cursor_type;
    if (
      cursorType === 'Bottom' &&
      typeof o.value === 'string' &&
      o.value !== '' &&
      (o.__typename === 'TimelineTimelineCursor' ||
        o.itemType === 'TimelineTimelineCursor' ||
        o.item_type === 'TimelineTimelineCursor')
    ) {
      cursors.push(o.value);
    }
    for (const child of Object.values(o)) if (child && typeof child === 'object') stack.push(child);
  }
  return cursors;
}

interface PacerOptions {
  /** Automatic loads allowed per window before the next one is held. */
  limit: number;
  windowMs: number;
  /** A load this soon after a click or Enter is the reader asking: never counted or held. */
  graceMs: number;
}

export const defaultPacerOptions: PacerOptions = { limit: 4, windowMs: 20_000, graceMs: 1_000 };

export class Pacer {
  private loads: number[] = [];
  private lastAction = Number.NEGATIVE_INFINITY;

  private readonly options: PacerOptions;

  constructor(options: PacerOptions = defaultPacerOptions) {
    this.options = options;
  }

  /** The reader clicked or pressed Enter/Space. */
  action(now: number) {
    this.lastAction = now;
  }

  /** Whether an automatic load right now would be held, without counting one. */
  wouldHold(now: number): boolean {
    if (now - this.lastAction < this.options.graceMs) return false;
    this.loads = this.loads.filter((time) => now - time < this.options.windowMs);
    return this.loads.length >= this.options.limit;
  }

  /** Whether an automatic load may go now. Counts it if so. */
  allow(now: number): boolean {
    if (now - this.lastAction < this.options.graceMs) return true;
    if (this.wouldHold(now)) return false;
    this.loads.push(now);
    return true;
  }

  /** Starts a fresh window: the reader asked for more, or moved to another page. */
  reset() {
    this.loads = [];
  }
}

/**
 * Holds Following's next-page request once the loaded posts reach the reader's Catch-up mark
 * (`boundary`), at most once per visit to Home. Pure state; hooks.ts feeds it Following responses
 * and messages from the Catch-up feature.
 */
export class CatchUpGate {
  /** Timestamp of the mark for this visit to Home, or 0 when inactive. */
  private boundary = 0;
  /** Oldest entry time seen in Recent-order Following responses during this visit. */
  private oldest = Number.POSITIVE_INFINITY;
  /** Whether loaded Following posts have reached `boundary`. */
  private reached = false;
  /** The reader already asked for older posts during this visit: don't hold again. */
  private passed = false;

  /** Sets this visit's mark. `0` turns the stop off without forgetting loaded posts or `passed`. */
  setMark(boundary: number) {
    if (boundary <= 0) {
      this.boundary = 0;
      this.reached = false;
      return;
    }
    this.boundary = boundary;
    this.reached = !this.passed && this.oldest <= boundary;
  }

  /** Notes the entry times from a Recent-order Following response on Home. */
  noteEntries(times: readonly number[]) {
    for (const time of times) {
      if (time < this.oldest) this.oldest = time;
    }
    if (this.boundary > 0 && !this.passed && this.oldest <= this.boundary) {
      this.reached = true;
    }
  }

  /**
   * The content script saw a Following post at or older than the mark already on the page
   * (e.g. X restored cached posts when returning to Home without re-fetching page 1).
   */
  markReached() {
    if (this.boundary > 0 && !this.passed) this.reached = true;
  }

  /** Whether a Recent-order Following next-page request should wait at the mark right now. */
  shouldHold(): boolean {
    return this.boundary > 0 && this.reached && !this.passed;
  }

  /** The reader asked for older posts: let the rest of this Home visit load freely. */
  pass() {
    if (this.boundary > 0) this.passed = true;
    this.reached = false;
  }

  /** Left the page: drop visit state so the next arrival on Home starts fresh. */
  reset() {
    this.boundary = 0;
    this.oldest = Number.POSITIVE_INFINITY;
    this.reached = false;
    this.passed = false;
  }
}
