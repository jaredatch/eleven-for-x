/**
 * The page script (MAIN world) and content script (isolated world) share the DOM but not
 * JavaScript objects. They talk with CustomEvents on `document` whose detail is a JSON string,
 * which crosses Firefox's Xray boundary without cloneInto().
 */

import type { XClient } from '../x/client.ts';

/** Feeds whose infinite scroll Eleven paces (see page/pace.ts). */
export type PacedSurface = 'replies' | 'timeline' | 'search';

/** What the pause pill shows: a paced surface or Catch-up's mark on Following. */
export type HoldKind = PacedSurface | 'catch-up';

/** Independent reasons a single next-page request can be held at the same time. */
export type HoldReason = 'pace' | 'catch-up' | 'reply-view';

/** Catch-up's updates to the page script (see features/catch-up and page/pace.ts). */
export type CatchUpMessage = { boundary: number } | { reached: true } | { reading: boolean };

/** Settings the page script needs, mirrored to localStorage so it can read them synchronously. */
export interface PageConfig {
  /** Force the Following timeline to chronological (Recent) order. */
  followingRecent: boolean;
  /** Reply order on a post's page, as X names it; empty leaves X's choice alone. */
  repliesRanking: '' | 'Relevance' | 'Recency' | 'Likes';
  /**
   * Feeds an enabled feature shrinks (collapsing or hiding posts), so X's infinite scroll there
   * is paced. Features declare it from page(); the engine merges them.
   */
  pace: PacedSurface[];
  /**
   * On Home, show a long post in full when its whole text is at most this many times its
   * preview (see page/expand.ts); 0 leaves every "Show more" alone.
   */
  expandPosts: number;
  /** Keep posts in full for "Copy as Markdown" (see page/posts.ts). */
  markdown: boolean;
}

/**
 * Payload sent on `events.config`. `cached: true` marks the startup fallback sent before
 * storage has loaded, so a missing cache cannot erase a tab-scoped override.
 */
export type PageConfigMessage = PageConfig & { cached?: true };

export const defaultPageConfig: PageConfig = {
  followingRecent: false,
  repliesRanking: '',
  pace: [],
  expandPosts: 0,
  markdown: false,
};

/**
 * Where each client's config is kept. Apart, so a page on one never starts with the request
 * edits of the other; the old client's key is the one from before there were two.
 */
export const PAGE_CONFIG_KEY = 'eleven:page-config';
export const pageConfigKey = (client: XClient) =>
  client === 'new' ? `${PAGE_CONFIG_KEY}:new` : PAGE_CONFIG_KEY;

/**
 * Tab-scoped override set when the reader picks Popular in X's own Following sort menu
 * (old client only). Kept in sessionStorage so it survives a reload and ends with the tab.
 */
export const FOLLOWING_POPULAR_KEY = 'eleven:following-popular';

export function readFollowingPopularOverride(): boolean {
  try {
    return sessionStorage.getItem(FOLLOWING_POPULAR_KEY) === '1';
  } catch {
    return false;
  }
}

export function writeFollowingPopularOverride(active: boolean) {
  try {
    if (active) sessionStorage.setItem(FOLLOWING_POPULAR_KEY, '1');
    else sessionStorage.removeItem(FOLLOWING_POPULAR_KEY);
  } catch {}
}

/** The config the last page on this client had, for before the settings have loaded. */
export function cachedPageConfig(client: XClient): PageConfig {
  try {
    const cached = JSON.parse(localStorage.getItem(pageConfigKey(client)) ?? '{}');
    return { ...defaultPageConfig, ...cached };
  } catch {
    return defaultPageConfig;
  }
}

export const events = {
  /** content → page: PageConfig */
  config: 'eleven:config',
  /** page → content: TweetMeta[] */
  tweets: 'eleven:tweets',
  /** page → content: UserMeta[] */
  users: 'eleven:users',
  /** page → content: TimelineEntry[] */
  entries: 'eleven:entries',
  /** page → content: 'recent' | 'popular', the order X just requested Following in */
  followingOrder: 'eleven:following-order',
  /**
   * content → page: boolean; whether the reader picked Popular in X's own Following sort menu
   * for this tab (old client only). While true, Following requests are left unrewritten.
   */
  followingOverride: 'eleven:following-override',
  /**
   * page → content: no detail; fired in response to `followingOverride(true)` when the page
   * script has already rewritten a ranked Following request to Recent during this page load, so
   * X's in-memory Popular timeline is actually newest first and only a reload gives a real one.
   */
  followingReloadNeeded: 'eleven:following-reload-needed',
  /** page → content: no detail; fired after pushState/replaceState */
  navigate: 'eleven:navigate',
  /** page → content: HoldKind; X's next page is held until the reader asks for it */
  paceHeld: 'eleven:pace-held',
  /**
   * content → page: string[], ids of posts on the page that no response had. What X's own store
   * knows of them (page/store.ts) comes back at once as `users` and `tweets`.
   */
  postsWanted: 'eleven:posts-wanted',
  /** content → page: optional HoldReason; send held request(s) for that reason, or all */
  paceRelease: 'eleven:pace-release',
  /** page → content: no detail; nothing is held any more (released, or the reader moved on) */
  paceCleared: 'eleven:pace-cleared',
  /** content → page: CatchUpMessage; the Catch-up mark for this visit to Home, or 0 when off */
  catchUp: 'eleven:catch-up',
  /** content → page: boolean; whether reply triage’s “People you follow” view is on for this post */
  replyView: 'eleven:reply-view',
  /** content → page: MarkdownAsk; answered at once with `markdownAnswer` */
  markdownAsk: 'eleven:markdown-ask',
  /** page → content: MarkdownAnswer, or nothing when the post isn't known */
  markdownAnswer: 'eleven:markdown-answer',
} as const;

/** A post to describe or write out as Markdown (see page/posts.ts). */
export interface MarkdownAsk {
  id: string;
  /** The post the page is about, when on a post's page: from it, the whole thread is meant. */
  focal?: string;
  /** Write the Markdown, not only say what it would be. */
  build: boolean;
  /** Include the loaded replies under the focal post. */
  replies?: boolean;
  /** Ids of replies (and answers to them) to leave out as filtered. */
  skip?: string[];
}

export function send(name: string, detail?: unknown) {
  document.dispatchEvent(
    new CustomEvent(name, { detail: detail === undefined ? '' : JSON.stringify(detail) }),
  );
}

export function receive<T>(name: string, callback: (detail: T) => void, signal?: AbortSignal) {
  document.addEventListener(
    name,
    (event) => {
      const raw = (event as CustomEvent<unknown>).detail;
      if (typeof raw !== 'string') return;
      try {
        callback((raw ? JSON.parse(raw) : undefined) as T);
      } catch (error) {
        console.error('[eleven]', error);
      }
    },
    { signal },
  );
}

/**
 * Asks the other world a question and returns its answer. Events are delivered before
 * dispatchEvent returns, so a listener that answers straight away has answered by then.
 */
export function ask<T>(question: string, answer: string, detail: unknown): T | undefined {
  let result: T | undefined;
  const controller = new AbortController();
  receive<T>(answer, (reply) => (result = reply), controller.signal);
  send(question, detail);
  controller.abort();
  return result;
}
