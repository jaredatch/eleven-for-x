// What features and folding ask about the posts on the page, answered for each of X's two web
// clients. The rest of the code names no client: it asks `xPage()`. Whoever finds out which
// client this is says so once, with `setXPage()`, before features start.
//
// "Post element" below is the element a post's treatment goes on, the one `XPage.post` matches.
// Old client: the timeline cell, which holds one post at most (or none: a header, a spacer).
// New client: the post itself, since one row can hold several.

import { tweetIdOf } from '../core/dom.ts';
import type { XClient } from './client.ts';
import { icon, sel, viewerHandle } from './selectors.ts';

/** One thing in a timeline, in reading order. */
export interface Part {
  /** A post's post element, or the element holding whatever else this is. */
  el: HTMLElement;
  /**
   * 'other' is anything that isn't a treatable post: a header, "Show more replies", the new
   * client's focused post. 'gap' is an empty cell the old client puts between conversations; it
   * takes no room.
   */
  kind: 'post' | 'other' | 'gap';
  /** The place of its row in the whole list, mounted or not. The old client doesn't say. */
  at?: string;
}

export interface XPage {
  readonly client: XClient;
  /**
   * Post elements, for `ctx.watch` and `querySelectorAll`. Quoted posts are never among them. The
   * post a page is about is one on the old client only (see `focused`).
   */
  readonly post: string;
  /** Matches when the post a page is about mounts. Ask `focused()` for its element. */
  readonly focusedPost: string;
  /** The post a post page is about: its post element, or on the new client its own element. */
  focused(): HTMLElement | null;
  /**
   * Every copy of it on the page, in document order. While one of the post's photos is open the
   * old client draws the post a second time beside it, with its replies under it, in `#layers`,
   * which comes before the page itself (seen live).
   */
  focusedAll(): HTMLElement[];
  /** The virtualized row an element is in: what X measures, mounts and removes. */
  row(el: Element): HTMLElement | null;
  /** The id of the post in a post element, or of the focused post given `focused()`. */
  idOf(el: Element): string | undefined;
  /** The line above a post saying why it is there ("X reposted", "Pinned"), if it has one. */
  socialLine(el: Element): HTMLElement | null;
  /** The handle in a post's "X reposted" line, as X writes it; undefined when it has none. */
  reposter(el: Element): string | undefined;
  /** Whether the page itself marks this post as an ad. */
  isAd(el: Element): boolean;
  /** The reader's own handle, in lowercase. */
  viewer(): string | undefined;
  /** Each timeline on the page: everything mounted in it, in reading order. */
  timelines(): Part[][];
}

const statusId = (path: string | null) => path?.match(/\/status\/(\d+)/)?.[1];
const handleIn = (link: Element | null | undefined) =>
  link?.getAttribute('href')?.match(/^\/(\w+)$/)?.[1];

const oldFocused = `${sel.tweet}[tabindex="-1"]`;

const oldPage: XPage = {
  client: 'old',
  post: sel.cell,
  focusedPost: oldFocused,
  focused: () => document.querySelector(oldFocused)?.closest<HTMLElement>(sel.cell) ?? null,
  focusedAll: () =>
    [...document.querySelectorAll(oldFocused)]
      .map((article) => article.closest<HTMLElement>(sel.cell))
      .filter((cell) => cell !== null),
  row: (el) => el.closest<HTMLElement>(sel.cell),
  idOf(el) {
    const article = el.querySelector(sel.tweet);
    return article ? tweetIdOf(article) : undefined;
  },
  socialLine: (el) => el.querySelector<HTMLElement>(sel.socialContext),
  // The line is inside a link to the reposter. "Pinned" has none.
  reposter: (el) => handleIn(el.querySelector(sel.socialContext)?.closest('a')),
  // Nothing checked in this client's markup tells an ad: X's responses do (TweetMeta.promoted).
  isAd: () => false,
  viewer: viewerHandle,
  timelines: () => [
    [...document.querySelectorAll<HTMLElement>(sel.cell)].map((el) => ({
      el,
      kind: el.querySelector(sel.tweet)
        ? 'post'
        : el.querySelector(':scope > * > *')
          ? 'other'
          : 'gap',
    })),
  ],
};

const newRow = 'li[data-index]';
/**
 * The focused post has no address of its own on it. (`:not([data-href])` keeps out a reply X
 * might give the same tabindex.)
 */
const newFocused = '[data-navigation-stop][tabindex="-1"]:not([data-href]):has(> article)';
/** Quoted posts have an address too, but another role; nothing inside a post is one of these. */
const newPost =
  '[role="article"][data-href]:not([role="article"] *, [data-navigation-stop][tabindex="-1"] > article *)';

/** Collects what is in a row: its posts, and anything else with something in it. */
function collect(el: HTMLElement, parts: Part[], at?: string) {
  if (el.matches(newPost)) parts.push({ el, kind: 'post', at });
  else if (el.querySelector(newPost)) {
    for (const child of el.children) collect(child as HTMLElement, parts, at);
  } else if (el.textContent?.trim() || !el.matches('div, li') || el.querySelector(':not(div)')) {
    // Empty boxes are left out: nothing shows there, so they come between nothing.
    parts.push({ el, kind: 'other', at });
  }
}

/** The part of `el` matching `selector` that isn't in a post quoted inside it. */
const own = (el: Element, selector: string) =>
  [...el.querySelectorAll<HTMLElement>(selector)].find((found) => {
    const quote = found.closest('[data-href]');
    return !quote || quote === el || !el.contains(quote);
  }) ?? null;

const newPage: XPage = {
  client: 'new',
  post: newPost,
  focusedPost: newFocused,
  focused: () => document.querySelector<HTMLElement>(newFocused),
  focusedAll: () => [...document.querySelectorAll<HTMLElement>(newFocused)],
  row: (el) => el.closest<HTMLElement>(newRow),
  // Never from a link inside the focused post: the first one can be a quoted post's.
  idOf: (el) =>
    statusId(el.getAttribute('data-href')) ??
    (el.matches(newFocused) ? statusId(location.pathname) : undefined),
  socialLine: (el) => own(el, '[id$="-social"]'),
  reposter(el) {
    const line = own(el, '[id$="-social"]');
    if (!line?.querySelector(icon('icon-repost-fill'))) return undefined;
    return [...line.querySelectorAll('a[href]')].map(handleIn).find(Boolean);
  },
  // The "Ad" link. Every post's aria-labelledby names this id: only an ad has the element.
  isAd: (el) => el.querySelector('[id$="-promoted"]') !== null,
  viewer: () =>
    handleIn(
      document.querySelector(`[data-app-frame-nav] nav a[href]:has(${icon('icon-person')})`),
    )?.toLowerCase(),
  timelines() {
    const lists = new Map<Element | null, Part[]>();
    for (const row of document.querySelectorAll<HTMLElement>(newRow)) {
      if (row.parentElement?.closest(newRow)) continue; // Part of the row it is in.
      const parts = lists.get(row.parentElement) ?? [];
      lists.set(row.parentElement, parts);
      collect(row, parts, row.dataset.index);
    }
    return [...lists.values()];
  },
};

let current = oldPage;

/** Which client the page is. Set by the engine, once it knows. */
export function setXPage(client: XClient) {
  current = client === 'new' ? newPage : oldPage;
}

/** The page as the current client draws it. Ask each time: don't keep it across features. */
export const xPage = (): XPage => current;
