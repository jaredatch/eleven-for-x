// Runs in X's own JavaScript world (MAIN) at document_start, before X's bundles load.
//
// Ground rule: observe, never originate. This script only reads responses X already asked
// for, adjusts parameters on requests X is already making, and (expand.ts only) edits a response
// on its way to X's own code. It never makes requests of its own. Every hook is wrapped so a bug
// here can't break x.com.

import {
  type CatchUpMessage,
  cachedPageConfig,
  defaultPageConfig,
  events,
  type HoldKind,
  type HoldReason,
  type MarkdownAsk,
  type PacedSurface,
  type PageConfig,
  type PageConfigMessage,
  readFollowingPopularOverride,
  receive,
  send,
  writeFollowingPopularOverride,
} from '../core/bridge.ts';
import { debug } from '../core/log.ts';
import { isPostPage, parseRoute } from '../core/route.ts';
import type { XClient } from '../x/client.ts';
import { expandPosts } from './expand.ts';
import { extractEntries, extractTweets, extractUsers, operationOf } from './extract.ts';
import {
  CatchUpGate,
  extractBottomCursors,
  isFollowingTimeline,
  isRepliesDetail,
  Pacer,
  surfaceOf,
} from './pace.ts';
import { extractPosts, PostStore } from './posts.ts';
import { XStore } from './store.ts';

let installed = false;

/** Installs every hook, once (see index.ts). `client` says which cached config to start from. */
export function installHooks(client: XClient) {
  if (installed) return;
  installed = true;
  let config: PageConfig = cachedPageConfig(client);
  // Old client only: if the reader picked Popular in X's own Following sort menu in this tab,
  // leave enableRanking untouched until they pick Recent again, change the setting, or close the tab.
  let followingPopularOverride = client === 'old' && readFollowingPopularOverride();
  // Once a Popular pick has been made on this page load, Catch-up stands down for the rest of the
  // load (no in-page resume even if the reader picks Recent again without reloading: they get
  // Recent posts with no divider or stop until their next page load).
  let catchUpStoodDown = followingPopularOverride;
  receive<PageConfigMessage>(events.config, ({ cached, ...next }) => {
    config = { ...defaultPageConfig, ...next };
    // Only clear a remembered pick from loaded settings: a missing localStorage cache sends the
    // default (followingRecent: false) with `cached: true` before storage responds. This also
    // clears the pick when Eleven's master switch is off (switching Eleven off and on starts fresh).
    if (client === 'old' && !cached && !config.followingRecent) {
      followingPopularOverride = false;
      catchUpStoodDown = false;
      writeFollowingPopularOverride(false);
    }
    // Settings changed: release pacing holds just as before, leaving any Catch-up hold intact.
    releaseHeld('pace');
  });
  receive<boolean>(events.followingOverride, (active) => {
    if (client !== 'old') return;
    followingPopularOverride = active === true && config.followingRecent;
    writeFollowingPopularOverride(followingPopularOverride);
    if (followingPopularOverride) {
      catchUpStoodDown = true;
      releaseHeld('catch-up', { consume: false });
    }
  });

  // Posts in full, for "Copy as Markdown": kept here and written out when the reader asks.
  const posts = new PostStore();
  receive<MarkdownAsk>(events.markdownAsk, ({ id, focal, build, replies, skip }) => {
    send(
      events.markdownAnswer,
      posts.answer(id, focal, build, replies ? { replies: true, skip } : undefined),
    );
  });

  // Responses from these operations carry the tweets features care about. A pattern, so that a
  // timeline X adds or renames is still read; the new client's search has a name of its own.
  const TWEET_OPERATIONS = /Timeline|Tweet|Bookmarks|Likes|^SearchByRawQuery$/;
  // And these are timelines, whose entries say when and why a post is there.
  const TIMELINES = /Timeline(?:Query)?$|^SearchByRawQuery$/;

  /** Old client only for now: Catch-up doesn't run on X's new client yet. */
  const isOldFollowing = (url: string, operation: string | undefined) =>
    client === 'old' && !url.startsWith('https://api.x.com/') && isFollowingTimeline(operation);

  /** Old client only for now: reply triage's "People you follow" view doesn't run on X's new client yet. */
  const isOldReplies = (url: string, operation: string | undefined) =>
    client === 'old' && !url.startsWith('https://api.x.com/') && isRepliesDetail(operation);

  function report(url: string, read: () => unknown, xhr?: XMLHttpRequest) {
    const operation = operationOf(url);
    if (!operation) return;
    try {
      const response = read();
      // Accounts turn up in any response: post authors, a profile, a hover card's lookup.
      const users = extractUsers(response);
      if (users.length) send(events.users, users);
      if (!TWEET_OPERATIONS.test(operation)) return;
      const cursors = extractBottomCursors(response);
      if (surfaceOf(operation)) remember(bottomCursors, cursors);
      // On the new client posts are only filtered where X's requests are paced (x/surface.ts), by
      // the page they are on. Should X rename one of those requests, its next pages couldn't be
      // held: its posts then go unread here (see `supplied` for the one other way in).
      else if (client === 'new' && cursors.length) return;
      const tweets = extractTweets(response);
      debug(operation, tweets.length, 'tweets');
      if (tweets.length) send(events.tweets, tweets);
      if (config.markdown) posts.add(extractPosts(response));
      if (TIMELINES.test(operation)) {
        const entries = extractEntries(response);
        if (entries.length) send(events.entries, entries);
        if (isOldFollowing(url, operation) && xhr) {
          const order = followingOrders.get(xhr);
          if (order === 'popular') {
            rememberFollowingCursors(cursors, 'popular');
          } else if (
            order === 'recent' &&
            !followingPopularOverride &&
            !catchUpStoodDown &&
            parseRoute(location.pathname).name === 'home'
          ) {
            rememberFollowingCursors(cursors, 'recent');
            // Promoted posts can carry old creation timestamps; never let an ad trigger the mark.
            const ads = new Set(tweets.filter((t) => t.promoted).map((t) => t.id));
            const times = entries
              .filter((entry) => entry.ids.some((id) => !ads.has(id)))
              .map((entry) => entry.time);
            if (times.length) catchUp.noteEntries(times);
          }
        }
      }
    } catch (error) {
      console.warn('[eleven] could not read', operation, error);
    }
  }

  // Posts that came without a request, from X's own store (store.ts). Filtering is only for pages
  // whose requests for more are held, and here no request has shown what those are called. So where
  // posts were supplied, any request with a cursor for the next page down is held, by any name.
  const store = client === 'new' ? new XStore() : undefined;
  /** The pages where the store supplied posts. */
  const supplied = new Set<string>();
  /** A post's page stays the same one with a photo of it open. */
  const pageKey = () => {
    const { name, id, path } = parseRoute(location.pathname);
    return name === 'status' ? `status ${id}` : path;
  };
  if (store) {
    receive<string[]>(events.postsWanted, (ids) => {
      const { tweets, users } = store.posts(ids);
      debug('Store:', tweets.length, 'posts for', ids.length, 'asked');
      if (!tweets.length) return;
      supplied.add(pageKey());
      if (users.length) send(events.users, users);
      send(events.tweets, tweets);
    });
  }

  /** The surface of a page the store supplied posts on. */
  function suppliedSurface(): PacedSurface | undefined {
    if (!supplied.has(pageKey())) return undefined;
    const { name } = parseRoute(location.pathname);
    return name === 'status' ? 'replies' : name === 'search' ? 'search' : 'timeline';
  }

  type Variables = Record<string, unknown>;

  /** Adjusts GraphQL variables on requests X is already sending. */
  function adjust(operation: string | undefined, variables: Variables): boolean {
    if (operation === 'TweetDetail' && config.repliesRanking) {
      if (
        typeof variables.rankingMode === 'string' &&
        variables.rankingMode !== config.repliesRanking
      ) {
        variables.rankingMode = config.repliesRanking;
        debug('Replies: requested', config.repliesRanking);
        return true;
      }
    }
    if (operation === 'HomeLatestTimeline' && typeof variables.enableRanking === 'boolean') {
      let changed = false;
      if (config.followingRecent && !followingPopularOverride && variables.enableRanking) {
        variables.enableRanking = false;
        debug('Following: requested most recent first');
        changed = true;
      }
      // Whoever chose it (Eleven or X's own sort menu), this is the order Following arrives in.
      send(events.followingOrder, variables.enableRanking ? 'popular' : 'recent');
      return changed;
    }
    return false;
  }

  function adjustUrl(url: string): string {
    try {
      const parsed = new URL(url, location.href);
      const raw = parsed.searchParams.get('variables');
      if (!raw) return url;
      const variables = JSON.parse(raw) as Variables;
      if (!adjust(operationOf(url), variables)) return url;
      parsed.searchParams.set('variables', JSON.stringify(variables));
      return parsed.toString();
    } catch {
      return url;
    }
  }

  function adjustBody(url: string, body: unknown): unknown {
    if (typeof body !== 'string') return body;
    try {
      const data = JSON.parse(body) as { variables?: Variables };
      if (!data.variables || !adjust(operationOf(url), data.variables)) return body;
      return JSON.stringify(data);
    } catch {
      return body;
    }
  }

  const API_FOLLOWING_PATH = /^\/graphql\/[^/]+\/HomeLatestTimelineQuery$/;
  const WEB_FOLLOWING_PATH = /^\/i\/api\/graphql\/[^/]+\/HomeLatestTimelineQuery$/;
  const ENABLE_RANKING_KEY_RE = /"enableRanking"[ \t\r\n]*:/g;
  const ENABLE_RANKING_TRUE_RE = /("enableRanking"[ \t\r\n]*:[ \t\r\n]*)true\b/g;

  function isNewFollowingUrl(input: string): boolean {
    try {
      const parsed = new URL(input, location.href);
      return (
        (parsed.origin === 'https://api.x.com' && API_FOLLOWING_PATH.test(parsed.pathname)) ||
        (parsed.origin === 'https://x.com' && WEB_FOLLOWING_PATH.test(parsed.pathname))
      );
    } catch {
      return false;
    }
  }

  function isPlainObject(value: unknown): value is Record<string, unknown> {
    if (!value || typeof value !== 'object') return false;
    const proto = Object.getPrototypeOf(value);
    return proto === Object.prototype || proto === null;
  }

  /** Reads an own string data property once without invoking getters. */
  function ownString(obj: unknown, key: string): string | undefined {
    if (!obj || typeof obj !== 'object') return undefined;
    const desc = Object.getOwnPropertyDescriptor(obj, key);
    return desc && 'value' in desc && typeof desc.value === 'string' ? desc.value : undefined;
  }

  function sameJson(a: unknown, b: unknown): boolean {
    if (Object.is(a, b)) return true;
    if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') return false;
    if (Array.isArray(a) || Array.isArray(b)) {
      return (
        Array.isArray(a) &&
        Array.isArray(b) &&
        a.length === b.length &&
        a.every((value, index) => sameJson(value, b[index]))
      );
    }
    const aKeys = Object.keys(a);
    const bKeys = Object.keys(b);
    if (aKeys.length !== bKeys.length) return false;
    const aRec = a as Record<string, unknown>;
    const bRec = b as Record<string, unknown>;
    for (const key of aKeys) {
      if (!Object.hasOwn(bRec, key) || !sameJson(aRec[key], bRec[key])) return false;
    }
    return true;
  }

  /**
   * Flips the single `"enableRanking": true` token in `rawBody` to `false` without re-serializing
   * the JSON (preserving big integers, spacing and escapes), and verifies by re-parsing that only
   * `variables.enableRanking` changed. Returns undefined if anything is uncertain.
   */
  function rewriteEnableRanking(
    rawBody: string,
    parsed: Record<string, unknown>,
  ): string | undefined {
    if ((rawBody.match(ENABLE_RANKING_KEY_RE)?.length ?? 0) !== 1) return undefined;
    const matches = [...rawBody.matchAll(ENABLE_RANKING_TRUE_RE)];
    if (matches.length !== 1) return undefined;
    const match = matches[0];
    if (!match || match.index === undefined) return undefined;
    const start = match.index + (match[1]?.length ?? 0);
    const rewritten = `${rawBody.slice(0, start)}false${rawBody.slice(start + 4)}`;
    let reparsed: unknown;
    try {
      reparsed = JSON.parse(rewritten);
    } catch {
      return undefined;
    }
    if (!isPlainObject(reparsed) || !isPlainObject(reparsed.variables)) return undefined;
    if (reparsed.variables.enableRanking !== false) return undefined;
    reparsed.variables.enableRanking = true;
    if (!sameJson(parsed, reparsed)) return undefined;
    return rewritten;
  }

  /**
   * Prepares a new-client `fetch` POST to `HomeLatestTimelineQuery`. Only touches a plain `init`
   * with an own string `body`; anything else or anything uncertain passes through unchanged.
   */
  function prepareNewFollowingFetch(
    input: string,
    init: RequestInit | undefined,
    rawBody: string,
  ): { init: RequestInit; body: string; order: 'recent' | 'popular' } | undefined {
    if (!isNewFollowingUrl(input) || !isPlainObject(init)) return undefined;
    if (ownString(init, 'method')?.toUpperCase() !== 'POST') return undefined;
    let parsed: unknown;
    try {
      parsed = JSON.parse(rawBody);
    } catch {
      return undefined;
    }
    if (!isPlainObject(parsed) || !isPlainObject(parsed.variables)) return undefined;
    const ranking = parsed.variables.enableRanking;
    if (typeof ranking !== 'boolean') return undefined;
    if (!ranking) return { init, body: rawBody, order: 'recent' };
    if (!config.followingRecent) return { init, body: rawBody, order: 'popular' };
    const rewritten = rewriteEnableRanking(rawBody, parsed);
    if (!rewritten) return { init, body: rawBody, order: 'popular' };
    const nextInit = Object.create(Object.getPrototypeOf(init)) as RequestInit;
    const descriptors = Object.getOwnPropertyDescriptors(init);
    descriptors.body = { ...descriptors.body, value: rewritten };
    Object.defineProperties(nextInit, descriptors);
    debug('Following: requested most recent first');
    return { init: nextInit, body: rewritten, order: 'recent' };
  }

  // Holding X's next-page requests (see pace.ts). Three independent reasons can hold a request:
  // burst pacing (`pace`), Catch-up's mark on Following (`catch-up`), and reply triage's
  // "People you follow" view (`reply-view`). Only requests for a page X itself pointed to as
  // "next page down" are held; a request wanted by multiple reasons is held once with all of them
  // recorded on it, and goes out unchanged once every reason holding it clears.
  const NAVIGATE_GRACE_MS = 100;
  interface HoldDecision {
    reasons: Set<HoldReason>;
    surface?: PacedSurface;
    /** Status id for an old-client TweetDetail Bottom-cursor request, if this is one. */
    replyPost?: string;
  }
  interface HeldRequest {
    reasons: Set<HoldReason>;
    surface?: PacedSurface;
    replyPost?: string;
    release: () => void;
    /** Gives X a short turn after navigation to abort the request before we send it anyway. */
    onNavigate?: () => void;
  }
  const pacer = new Pacer();
  const catchUp = new CatchUpGate();
  const bottomCursors = new Set<string>();
  /**
   * Bottom cursors returned by old-client Following responses, mapped to the sort order of the
   * request that produced them. Used both to recognize Following's next-page cursors and to know
   * the order of a paginated request that omits `enableRanking`.
   */
  const followingCursors = new Map<string, 'recent' | 'popular'>();
  const followingOrders = new WeakMap<XMLHttpRequest, 'recent' | 'popular'>();
  const held = new Set<HeldRequest>();
  const heldXhrs = new WeakMap<XMLHttpRequest, () => void>();
  /**
   * Whether the reader is currently reading Following in Recent order, as reported by the
   * Catch-up feature. Defaults to false: if no confirmation has arrived, never hold for Catch-up.
   */
  let catchUpReading = false;
  /**
   * Whether reply triage's "People you follow" view is currently on for the post on screen, as
   * reported by the feature. Defaults to false: the page script never guesses.
   */
  let replyView = false;

  function remember(target: Set<string>, cursors: string[]) {
    for (const cursor of cursors) target.add(cursor);
    for (const old of target) {
      if (target.size <= 200) break;
      target.delete(old);
    }
  }

  function rememberFollowingCursors(cursors: string[], order: 'recent' | 'popular') {
    for (const cursor of cursors) followingCursors.set(cursor, order);
    for (const old of followingCursors.keys()) {
      if (followingCursors.size <= 200) break;
      followingCursors.delete(old);
    }
  }

  function variablesOf(url: string, body: unknown): Variables | undefined {
    try {
      const raw = new URL(url, location.href).searchParams.get('variables');
      const variables = raw
        ? JSON.parse(raw)
        : typeof body === 'string'
          ? JSON.parse(body)?.variables
          : undefined;
      return variables && typeof variables === 'object' ? (variables as Variables) : undefined;
    } catch {
      return undefined;
    }
  }

  /**
   * Order a HomeLatestTimeline request asks for (after adjustUrl/adjustBody). When the request
   * omits `enableRanking`, falls back to the order recorded for its cursor — never a global order.
   */
  function followingOrderOf(url: string, body: unknown): 'recent' | 'popular' | undefined {
    const variables = variablesOf(url, body);
    if (typeof variables?.enableRanking === 'boolean') {
      return variables.enableRanking ? 'popular' : 'recent';
    }
    const cursor = typeof variables?.cursor === 'string' ? variables.cursor : undefined;
    return cursor ? followingCursors.get(cursor) : undefined;
  }

  /** Whether a HomeLatestTimeline request is a known first-page shape (parsed variables, no cursor). */
  function isFirstPageFollowing(url: string, body: unknown): boolean {
    const variables = variablesOf(url, body);
    return variables !== undefined && !('cursor' in variables && variables.cursor);
  }

  function notify(name: string, detail?: unknown) {
    try {
      send(name, detail);
    } catch (error) {
      console.warn('[eleven] could not notify', name, error);
    }
  }

  function hasReason(reason: HoldReason): boolean {
    for (const item of held) if (item.reasons.has(reason)) return true;
    return false;
  }

  function currentHold(): HoldKind | undefined {
    let replyViewHeld = false;
    let paceSurface: PacedSurface | undefined;
    for (const item of held) {
      if (item.reasons.has('catch-up')) return 'catch-up';
      if (item.reasons.has('reply-view')) replyViewHeld = true;
      if (!paceSurface && item.reasons.has('pace') && item.surface) paceSurface = item.surface;
    }
    if (replyViewHeld) return 'replies';
    return paceSurface;
  }

  let shownNotice: HoldKind | undefined;

  function syncNotice() {
    const next = currentHold();
    if (next === shownNotice) return;
    shownNotice = next;
    if (next) notify(events.paceHeld, next);
    else notify(events.paceCleared);
  }

  /**
   * Whether this request should wait on the reader, and for which reason(s). Runs inside X's own
   * `send` and `fetch`, so a failure here holds nothing.
   */
  function holdDecision(
    url: string,
    body: unknown,
    followingOrder?: 'recent' | 'popular',
  ): HoldDecision | undefined {
    try {
      const operation = operationOf(url);
      const variables = variablesOf(url, body);
      const cursor = typeof variables?.cursor === 'string' ? variables.cursor : undefined;
      if (!cursor) return undefined;

      const route = parseRoute(location.pathname);
      const reasons = new Set<HoldReason>();

      if (
        isOldFollowing(url, operation) &&
        followingOrder === 'recent' &&
        !followingPopularOverride &&
        !catchUpStoodDown &&
        route.name === 'home' &&
        catchUpReading &&
        catchUp.shouldHold() &&
        followingCursors.get(cursor) === 'recent'
      ) {
        reasons.add('catch-up');
      }

      const onPost = isPostPage(route);
      const replyPost =
        isOldReplies(url, operation) && bottomCursors.has(cursor)
          ? typeof variables?.focalTweetId === 'string'
            ? variables.focalTweetId
            : onPost
              ? route.id
              : undefined
          : undefined;
      if (replyView && onPost && replyPost && replyPost === route.id) {
        reasons.add('reply-view');
      }

      const fromStore = suppliedSurface();
      const surface = surfaceOf(operation) ?? fromStore;
      if (
        surface &&
        config.pace.includes(surface) &&
        (bottomCursors.has(cursor) || Boolean(fromStore && store?.isBottom(cursor)))
      ) {
        const paceActive = hasReason('pace');
        if (reasons.has('catch-up') || reasons.has('reply-view')) {
          // Already waiting on Catch-up or the reply view: check whether burst pacing also wants
          // it without charging an unsent request against the burst window.
          if (paceActive || pacer.wouldHold(Date.now())) reasons.add('pace');
        } else if (paceActive || !pacer.allow(Date.now())) {
          reasons.add('pace');
        }
      }

      if (!reasons.size) return undefined;
      return { reasons, surface: reasons.has('pace') ? surface : undefined, replyPost };
    } catch (error) {
      console.warn('[eleven] could not pace', url, error);
      return undefined;
    }
  }

  function abortReason(signal: AbortSignal): unknown {
    return signal.reason !== undefined
      ? signal.reason
      : new DOMException('The operation was aborted.', 'AbortError');
  }

  function enqueueHeld(entry: HeldRequest) {
    held.add(entry);
    const next = currentHold();
    if (next && next !== shownNotice) {
      debug('Pace: holding', next, 'until the reader asks for more');
    }
    syncNotice();
  }

  /**
   * Releases `reason` (or all reasons when omitted) from held requests, sending any that no longer
   * have a reason to wait. When the reader asks for older posts (`consume: true`), Catch-up stands
   * down for the rest of this Home visit.
   */
  function releaseHeld(reason?: HoldReason, { consume = true } = {}) {
    if (!reason || reason === 'pace') pacer.reset();
    const ready: HeldRequest[] = [];
    let releasedCatchUp = false;
    for (const item of held) {
      if (reason) {
        if (item.reasons.delete(reason) && reason === 'catch-up') releasedCatchUp = true;
      } else {
        if (item.reasons.has('catch-up')) releasedCatchUp = true;
        item.reasons.clear();
      }
      if (item.reasons.size === 0) {
        held.delete(item);
        ready.push(item);
      }
    }
    // When the reply view goes off and ordinary pacing isn't already holding anything, start
    // ordinary pacing from a fresh window.
    if (reason === 'reply-view' && !hasReason('pace')) pacer.reset();
    if (consume && releasedCatchUp) catchUp.pass();
    for (const item of ready) {
      try {
        item.release();
      } catch (error) {
        console.warn('[eleven] could not send held request', error);
      }
    }
    syncNotice();
  }

  function releaseOnNavigate(prevPath: string, nextPath: string) {
    const prev = parseRoute(prevPath);
    const next = parseRoute(nextPath);
    if (
      replyView &&
      isPostPage(prev) &&
      isPostPage(next) &&
      prev.id !== undefined &&
      prev.id === next.id
    ) {
      // Narrow exception for the active reply view: opening a photo/video over the same post and
      // returning keeps the view flag and every request held with 'reply-view' intact.
      const releasing: HeldRequest[] = [];
      for (const item of held) {
        if (item.reasons.has('reply-view')) continue;
        held.delete(item);
        releasing.push(item);
      }
      for (const item of releasing) {
        item.reasons.clear();
        try {
          if (item.onNavigate) item.onNavigate();
          else item.release();
        } catch (error) {
          console.warn('[eleven] could not send held request', error);
        }
      }
      syncNotice();
      return;
    }
    pacer.reset();
    catchUp.reset();
    catchUpReading = false;
    replyView = false;
    const items = [...held];
    held.clear();
    for (const item of items) {
      item.reasons.clear();
      try {
        if (item.onNavigate) item.onNavigate();
        else item.release();
      } catch (error) {
        console.warn('[eleven] could not send held request', error);
      }
    }
    syncNotice();
  }

  function holdXhr(xhr: XMLHttpRequest, decision: HoldDecision, sendFn: () => void) {
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const cleanup = () => {
      if (timer !== undefined) {
        clearTimeout(timer);
        timer = undefined;
      }
      if (heldXhrs.get(xhr) === onAbort) heldXhrs.delete(xhr);
    };

    const release = () => {
      if (settled) return;
      settled = true;
      cleanup();
      sendFn();
    };

    const onAbort = () => {
      if (settled) return;
      settled = true;
      cleanup();
      if (held.delete(entry)) syncNotice();
    };

    const entry: HeldRequest = {
      reasons: new Set(decision.reasons),
      surface: decision.surface,
      replyPost: decision.replyPost,
      release,
      onNavigate: () => {
        if (settled) return;
        timer = setTimeout(release, NAVIGATE_GRACE_MS);
      },
    };
    // Register cancellation before enqueueHeld announces paceHeld, so an abort during that
    // synchronous dispatch drops the request cleanly.
    heldXhrs.set(xhr, onAbort);
    enqueueHeld(entry);
  }

  function waitHeld(decision: HoldDecision, signal: AbortSignal | undefined): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      let settled = false;
      let timer: ReturnType<typeof setTimeout> | undefined;

      const cleanup = () => {
        if (timer !== undefined) {
          clearTimeout(timer);
          timer = undefined;
        }
        try {
          signal?.removeEventListener('abort', onAbort);
        } catch {}
      };

      const release = () => {
        if (settled) return;
        settled = true;
        cleanup();
        resolve();
      };

      const onAbort = () => {
        if (settled) return;
        settled = true;
        cleanup();
        if (held.delete(entry)) syncNotice();
        reject(abortReason(signal as AbortSignal));
      };

      const entry: HeldRequest = {
        reasons: new Set(decision.reasons),
        surface: decision.surface,
        replyPost: decision.replyPost,
        release,
        onNavigate: signal
          ? () => {
              if (settled) return;
              if (signal.aborted) {
                onAbort();
                return;
              }
              timer = setTimeout(release, NAVIGATE_GRACE_MS);
            }
          : undefined,
      };

      if (signal) {
        try {
          signal.addEventListener('abort', onAbort, { once: true });
        } catch (error) {
          console.warn('[eleven] could not listen for abort', error);
          resolve();
          return;
        }
      }
      enqueueHeld(entry);
    });
  }

  receive<HoldReason | undefined>(events.paceRelease, (reason) => {
    if (reason === 'pace' || reason === 'catch-up' || reason === 'reply-view') releaseHeld(reason);
    else releaseHeld();
  });
  receive<boolean>(events.replyView, (active) => {
    // Handle any pending navigation first (e.g. popstate where the content script's listener ran
    // before ours) so a real departure uses navigation's abort grace instead of sending at once.
    maybeNavigated();
    const next = active === true;
    if (next) {
      replyView = true;
      const route = parseRoute(location.pathname);
      if (isPostPage(route) && route.id) {
        for (const item of held) {
          if (item.replyPost === route.id) item.reasons.add('reply-view');
        }
        syncNotice();
      }
      return;
    }
    if (!replyView && !hasReason('reply-view')) return;
    replyView = false;
    releaseHeld('reply-view');
  });
  receive<CatchUpMessage>(events.catchUp, (message) => {
    if ('reached' in message) {
      catchUp.markReached();
      return;
    }
    if ('reading' in message) {
      catchUpReading = message.reading;
      if (!message.reading) releaseHeld('catch-up', { consume: false });
      return;
    }
    catchUp.setMark(message.boundary);
    if (message.boundary <= 0) {
      catchUpReading = false;
      releaseHeld('catch-up', { consume: false });
    }
  });
  for (const type of ['pointerdown', 'keydown'] as const) {
    document.addEventListener(
      type,
      (event) => {
        if (event instanceof KeyboardEvent && event.key !== 'Enter' && event.key !== ' ') return;
        pacer.action(Date.now());
      },
      true,
    );
  }

  // A new page starts a fresh window. Non-abortable requests go out right away (leaving one
  // pending could leave X's state stuck loading); abortable fetches wait briefly so X can cancel
  // them on unmount without Eleven sending a request X is about to drop.
  let lastPath = location.pathname;
  function maybeNavigated() {
    const nextPath = location.pathname;
    if (nextPath === lastPath) return;
    const prevPath = lastPath;
    lastPath = nextPath;
    releaseOnNavigate(prevPath, nextPath);
  }
  window.addEventListener('popstate', maybeNavigated);

  // XMLHttpRequest: X's web app sends GraphQL calls this way.
  const requestUrls = new WeakMap<XMLHttpRequest, string>();

  // What X reads back. Eleven's own reading always uses the response as X's server sent it.
  const textGetter = Object.getOwnPropertyDescriptor(XMLHttpRequest.prototype, 'responseText');
  const responseGetter = Object.getOwnPropertyDescriptor(XMLHttpRequest.prototype, 'response');
  const rawText = (xhr: XMLHttpRequest): string => textGetter?.get?.call(xhr) ?? xhr.responseText;
  const rawResponse = (xhr: XMLHttpRequest): unknown =>
    responseGetter?.get ? responseGetter.get.call(xhr) : xhr.response;

  // The one edit to a response (see expand.ts): on Home's timelines and a post's page, a long post
  // that is only a little over X's cut-off gets its whole text. Worked out once per response, from a copy.
  const EXPANDABLE = new Set(['HomeTimeline', 'HomeLatestTimeline', 'TweetDetail']);
  const expanded = new WeakMap<XMLHttpRequest, { json: unknown; text?: string } | null>();

  // Another extension may wrap these getters too, and its wrapper can read one through the other
  // (or through ours). So a response is marked as settled before its text is read: a read that
  // comes back around gets it as the server sent it. Any failure turns expanding off for the page.
  let expandBroken = false;

  function expandedResponse(xhr: XMLHttpRequest) {
    const url = requestUrls.get(xhr);
    if (expandBroken || !config.expandPosts || !url || xhr.readyState !== 4) return undefined;
    let entry = expanded.get(xhr);
    if (entry === undefined) {
      entry = null;
      expanded.set(xhr, entry);
      try {
        const operation = operationOf(url);
        if (operation && EXPANDABLE.has(operation) && xhr.status === 200) {
          const json: unknown =
            xhr.responseType === 'json'
              ? structuredClone(rawResponse(xhr))
              : JSON.parse(rawText(xhr));
          const count = expandPosts(json, config.expandPosts);
          debug('Expand:', count, 'posts shown in full');
          if (count) {
            entry = { json };
            expanded.set(xhr, entry);
          }
        }
      } catch (error) {
        expandBroken = true;
        console.warn('[eleven] could not expand posts; left off for this page', error);
      }
    }
    return entry ?? undefined;
  }

  if (textGetter?.get && responseGetter?.get) {
    Object.defineProperty(XMLHttpRequest.prototype, 'responseText', {
      ...textGetter,
      get(this: XMLHttpRequest) {
        const raw = rawText(this); // Throws for a non-text response, as it always has.
        const entry = expandedResponse(this);
        if (!entry) return raw;
        entry.text ??= JSON.stringify(entry.json);
        return entry.text;
      },
    });
    Object.defineProperty(XMLHttpRequest.prototype, 'response', {
      ...responseGetter,
      get(this: XMLHttpRequest) {
        const raw = rawResponse(this);
        const entry = expandedResponse(this);
        if (!entry) return raw;
        if (this.responseType === 'json') return entry.json;
        if (typeof raw !== 'string') return raw;
        entry.text ??= JSON.stringify(entry.json);
        return entry.text;
      },
    });
  }
  const xhrOpen = XMLHttpRequest.prototype.open;
  const xhrSend = XMLHttpRequest.prototype.send;
  const xhrAbort = XMLHttpRequest.prototype.abort;
  const xhrListening = new WeakSet<XMLHttpRequest>();

  XMLHttpRequest.prototype.open = function (
    this: XMLHttpRequest,
    method: string,
    url: string | URL,
    ...rest: unknown[]
  ) {
    // Reset all per-request state so a reused XHR never inherits an earlier request's URL, order,
    // expanded response, or hold.
    heldXhrs.get(this)?.();
    requestUrls.delete(this);
    followingOrders.delete(this);
    expanded.delete(this);
    let target = String(url);
    if (target.includes('/graphql/')) {
      // Request rewriting is for the old client only; never rewrite api.x.com calls.
      if (!target.startsWith('https://api.x.com/')) target = adjustUrl(target);
      requestUrls.set(this, target);
      if (!xhrListening.has(this)) {
        xhrListening.add(this);
        this.addEventListener('load', () => {
          const current = requestUrls.get(this);
          // An error (a 429 when X rate-limits its own polling) isn't a response to read.
          if (!current || this.status < 200 || this.status >= 300) return;
          report(
            current,
            () => (this.responseType === 'json' ? rawResponse(this) : JSON.parse(rawText(this))),
            this,
          );
        });
      }
    }
    // biome-ignore lint/suspicious/noExplicitAny: forwarding the original overloads
    return (xhrOpen as any).call(this, method, target, ...rest);
  };

  XMLHttpRequest.prototype.send = function (
    this: XMLHttpRequest,
    body?: Document | XMLHttpRequestBodyInit | null,
  ) {
    const url = requestUrls.get(this);
    const adjusted =
      url && !url.startsWith('https://api.x.com/') ? (adjustBody(url, body) as typeof body) : body;
    const operation = url ? operationOf(url) : undefined;
    const order =
      url && isOldFollowing(url, operation) ? followingOrderOf(url, adjusted) : undefined;
    if (order) followingOrders.set(this, order);
    const firstPage =
      Boolean(url) &&
      isOldFollowing(url as string, operation) &&
      isFirstPageFollowing(url as string, adjusted);
    const decision = url ? holdDecision(url, adjusted, order) : undefined;
    if (decision) {
      holdXhr(this, decision, () => xhrSend.call(this, adjusted));
      return;
    }
    if (firstPage) {
      notify(events.followingFirstPage, order);
    }
    return xhrSend.call(this, adjusted);
  };

  XMLHttpRequest.prototype.abort = function (this: XMLHttpRequest) {
    heldXhrs.get(this)?.();
    return xhrAbort.call(this);
  };

  // fetch: used by X's new client (https://api.x.com/graphql/<id>/<op>, or same-origin
  // /i/api/graphql/). On the new client, only POST HomeLatestTimelineQuery with a plain init and
  // own string body has `enableRanking` adjusted in place; everything else passes through as-is.
  const originalFetch = window.fetch;
  window.fetch = async function (...args: Parameters<typeof fetch>) {
    const [input, init] = args;
    let url = '';
    let signal: AbortSignal | undefined;
    let decision: HoldDecision | undefined;
    let nextInit = init;
    let followingOrder: 'recent' | 'popular' | undefined;
    try {
      url = String(input instanceof Request ? input.url : input);
      if (url.includes('/graphql/')) {
        signal =
          init?.signal !== undefined
            ? (init.signal ?? undefined)
            : input instanceof Request
              ? input.signal
              : undefined;
        if (!signal?.aborted) {
          const rawBody = ownString(init, 'body');
          let outBody: unknown = rawBody;
          if (client === 'new' && typeof input === 'string' && rawBody !== undefined) {
            const prepared = prepareNewFollowingFetch(input, init, rawBody);
            if (prepared) {
              nextInit = prepared.init;
              outBody = prepared.body;
              followingOrder = prepared.order;
            }
          }
          decision = holdDecision(url, outBody);
        }
      }
    } catch (error) {
      console.warn('[eleven] could not inspect fetch', error);
      nextInit = init;
      followingOrder = undefined;
    }
    if (decision) {
      await waitHeld(decision, signal);
      if (signal?.aborted) throw abortReason(signal);
    }
    if (followingOrder) notify(events.followingOrder, followingOrder);
    const response =
      nextInit === init
        ? await originalFetch.apply(this, args)
        : await originalFetch.call(this, input, nextInit);
    if (url.includes('/graphql/')) {
      try {
        if (response.ok) {
          response
            .clone()
            .json()
            .then((json) => report(url, () => json))
            .catch(() => {});
        }
      } catch (error) {
        console.warn('[eleven] could not read fetch response', error);
      }
    }
    return response;
  };

  // Client-side navigation. popstate is visible to the content script directly.
  for (const method of ['pushState', 'replaceState'] as const) {
    const original = history[method];
    history[method] = function (this: History, ...args: Parameters<History['pushState']>) {
      const result = original.apply(this, args);
      // Reset the old page's holds and visit state before the content script reacts to the new one.
      maybeNavigated();
      send(events.navigate);
      return result;
    };
  }
}
