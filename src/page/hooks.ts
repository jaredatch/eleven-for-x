// Runs in X's own JavaScript world (MAIN) at document_start, before X's bundles load.
//
// Ground rule: observe, never originate. This script only reads responses X already asked
// for, adjusts parameters on requests X is already making, and (expand.ts only) edits a response
// on its way to X's own code. It never makes requests of its own. Every hook is wrapped so a bug
// here can't break x.com.

import {
  cachedPageConfig,
  defaultPageConfig,
  events,
  type MarkdownAsk,
  type PacedSurface,
  type PageConfig,
  receive,
  send,
} from '../core/bridge.ts';
import { debug } from '../core/log.ts';
import { parseRoute } from '../core/route.ts';
import type { XClient } from '../x/client.ts';
import { expandPosts } from './expand.ts';
import { extractEntries, extractTweets, extractUsers, operationOf } from './extract.ts';
import { extractBottomCursors, Pacer, surfaceOf } from './pace.ts';
import { extractPosts, PostStore } from './posts.ts';
import { XStore } from './store.ts';

let installed = false;

/** Installs every hook, once (see index.ts). `client` says which cached config to start from. */
export function installHooks(client: XClient) {
  if (installed) return;
  installed = true;
  let config: PageConfig = cachedPageConfig(client);
  receive<PageConfig>(events.config, (next) => {
    config = { ...defaultPageConfig, ...next };
    // Settings changed (perhaps pacing turned off): don't leave anything waiting on a pill.
    releaseHeld();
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

  function report(url: string, read: () => unknown) {
    const operation = operationOf(url);
    if (!operation) return;
    try {
      const response = read();
      // Accounts turn up in any response: post authors, a profile, a hover card's lookup.
      const users = extractUsers(response);
      if (users.length) send(events.users, users);
      if (!TWEET_OPERATIONS.test(operation)) return;
      const cursors = extractBottomCursors(response);
      if (surfaceOf(operation)) rememberCursors(cursors);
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
      if (config.followingRecent && variables.enableRanking) {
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

  // Pacing X's infinite scroll (see pace.ts). Only requests for a page X itself pointed to as
  // "next page down" are paced; held ones go out unchanged when the reader asks for more.
  const NAVIGATE_GRACE_MS = 100;
  interface HeldRequest {
    release: () => void;
    /** Gives X a short turn after navigation to abort the request before we send it anyway. */
    onNavigate?: () => void;
  }
  const pacer = new Pacer();
  const bottomCursors = new Set<string>();
  const held = new Set<HeldRequest>();

  function rememberCursors(cursors: string[]) {
    for (const cursor of cursors) bottomCursors.add(cursor);
    for (const old of bottomCursors) {
      if (bottomCursors.size <= 200) break;
      bottomCursors.delete(old);
    }
  }

  function cursorOf(url: string, body: unknown): string | undefined {
    try {
      const raw = new URL(url, location.href).searchParams.get('variables');
      const variables = (
        raw ? JSON.parse(raw) : typeof body === 'string' ? JSON.parse(body)?.variables : undefined
      ) as Variables | undefined;
      return typeof variables?.cursor === 'string' ? variables.cursor : undefined;
    } catch {
      return undefined;
    }
  }

  function notify(name: string, detail?: unknown) {
    try {
      send(name, detail);
    } catch (error) {
      console.warn('[eleven] could not notify', name, error);
    }
  }

  /**
   * Which surface to hold this request under, if X is scrolling itself to a new page faster than
   * a reader would. Runs inside X's own `send` and `fetch`, so a failure here holds nothing.
   */
  function holdSurface(url: string, body: unknown): PacedSurface | undefined {
    try {
      const fromStore = suppliedSurface();
      const surface = surfaceOf(operationOf(url)) ?? fromStore;
      if (!surface || !config.pace.includes(surface)) return undefined;
      const cursor = cursorOf(url, body);
      if (!cursor) return undefined;
      // A first page that came with the HTML had its cursor there too. Only then is the store
      // asked: looking there takes long enough to notice, and X polls with new cursors all day.
      if (!bottomCursors.has(cursor) && !(fromStore && store?.isBottom(cursor))) return undefined;
      if (held.size) return surface; // Already waiting on the reader; queue behind it.
      if (pacer.allow(Date.now())) return undefined;
      return surface;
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

  function enqueueHeld(surface: PacedSurface, item: HeldRequest) {
    const first = held.size === 0;
    held.add(item);
    if (first) {
      debug('Pace: holding', surface, 'until the reader asks for more');
      notify(events.paceHeld, surface);
    }
  }

  function releaseHeld() {
    pacer.reset();
    const items = [...held];
    held.clear();
    for (const item of items) {
      try {
        item.release();
      } catch (error) {
        console.warn('[eleven] could not send held request', error);
      }
    }
    if (items.length) notify(events.paceCleared);
  }

  function releaseOnNavigate() {
    pacer.reset();
    const items = [...held];
    held.clear();
    for (const item of items) {
      try {
        if (item.onNavigate) item.onNavigate();
        else item.release();
      } catch (error) {
        console.warn('[eleven] could not send held request', error);
      }
    }
    if (items.length) notify(events.paceCleared);
  }

  function waitHeld(surface: PacedSurface, signal: AbortSignal | undefined): Promise<void> {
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
        if (held.delete(item) && held.size === 0) notify(events.paceCleared);
        reject(abortReason(signal as AbortSignal));
      };

      const item: HeldRequest = {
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
      enqueueHeld(surface, item);
    });
  }

  receive(events.paceRelease, releaseHeld);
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
    if (location.pathname === lastPath) return;
    lastPath = location.pathname;
    releaseOnNavigate();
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

  XMLHttpRequest.prototype.open = function (
    this: XMLHttpRequest,
    method: string,
    url: string | URL,
    ...rest: unknown[]
  ) {
    let target = String(url);
    if (target.includes('/graphql/')) {
      // Request rewriting is for the old client only; never rewrite api.x.com calls.
      if (!target.startsWith('https://api.x.com/')) target = adjustUrl(target);
      requestUrls.set(this, target);
      this.addEventListener('load', () => {
        // An error (a 429 when X rate-limits its own polling) isn't a response to read.
        if (this.status < 200 || this.status >= 300) return;
        report(target, () =>
          this.responseType === 'json' ? rawResponse(this) : JSON.parse(rawText(this)),
        );
      });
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
    const surface = url ? holdSurface(url, adjusted) : undefined;
    if (surface) {
      enqueueHeld(surface, { release: () => xhrSend.call(this, adjusted) });
      return;
    }
    return xhrSend.call(this, adjusted);
  };

  // fetch: used by X's new client (https://api.x.com/graphql/<id>/<op>). Requests and init
  // pass through untouched: request rewriting is old-client XHR only for now.
  const originalFetch = window.fetch;
  window.fetch = async function (input: RequestInfo | URL, init?: RequestInit) {
    let url = '';
    let signal: AbortSignal | undefined;
    let surface: PacedSurface | undefined;
    try {
      url = String(input instanceof Request ? input.url : input);
      if (url.includes('/graphql/')) {
        signal =
          init?.signal !== undefined
            ? (init.signal ?? undefined)
            : input instanceof Request
              ? input.signal
              : undefined;
        if (!signal?.aborted) surface = holdSurface(url, init?.body);
      }
    } catch (error) {
      console.warn('[eleven] could not inspect fetch', error);
    }
    if (surface) {
      await waitHeld(surface, signal);
      if (signal?.aborted) throw abortReason(signal);
    }
    const response = await originalFetch.call(this, input, init);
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
      send(events.navigate);
      maybeNavigated();
      return result;
    };
  }
}
