type Child = Node | string | false | null | undefined;
type Attrs = Record<string, string | number | boolean | EventListener | undefined>;

/**
 * Tiny element builder. Never uses innerHTML, which keeps AMO review clean and makes
 * injecting untrusted text impossible.
 */
export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs: Attrs = {},
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [name, value] of Object.entries(attrs)) {
    if (value === undefined || value === false) continue;
    if (typeof value === 'function') el.addEventListener(name.slice(2).toLowerCase(), value);
    else if (value === true) el.setAttribute(name, '');
    else el.setAttribute(name, String(value));
  }
  for (const child of children) if (child) el.append(child);
  return el;
}

/** Builds an inline SVG element from trusted markup bundled with the extension. */
export function svg(markup: string): SVGSVGElement {
  const doc = new DOMParser().parseFromString(markup, 'image/svg+xml');
  return document.importNode(doc.documentElement, true) as unknown as SVGSVGElement;
}

interface Watch {
  selector: string;
  callback: (el: HTMLElement) => void;
  seen: WeakSet<Element>;
}

const watches = new Set<Watch>();
let observer: MutationObserver | undefined;

function check(watch: Watch, el: Element) {
  if (watch.seen.has(el)) return;
  watch.seen.add(el);
  try {
    watch.callback(el as HTMLElement);
  } catch (error) {
    console.error('[eleven]', error);
  }
}

function scan(watch: Watch, root: ParentNode) {
  if (root instanceof Element && root.matches(watch.selector)) check(watch, root);
  for (const el of root.querySelectorAll(watch.selector)) check(watch, el);
}

/**
 * One shared MutationObserver for every feature. Callbacks run in the observer's microtask,
 * before the browser paints, so X's content can be hidden without flicker.
 */
export function watch(selector: string, callback: (el: HTMLElement) => void, signal?: AbortSignal) {
  const entry: Watch = { selector, callback, seen: new WeakSet() };
  watches.add(entry);
  signal?.addEventListener('abort', () => watches.delete(entry));
  scan(entry, document);

  observer ??= new MutationObserver((mutations) => {
    for (const mutation of mutations) {
      for (const node of mutation.addedNodes) {
        if (node.nodeType !== Node.ELEMENT_NODE) continue;
        for (const w of watches) scan(w, node as Element);
      }
    }
  });
  observer.observe(document, { childList: true, subtree: true });
}

/** Has every watch that matches an element look at it again: X put something else in it. */
export function recheck(el: Element) {
  for (const w of watches) {
    if (!el.matches(w.selector)) continue;
    w.seen.delete(el);
    check(w, el);
  }
}

/** The tweet id of a timeline `article[data-testid="tweet"]`, from its timestamp permalink. */
export function tweetIdOf(article: Element): string | undefined {
  const link = article.querySelector('a[href*="/status/"] time')?.closest('a');
  return link?.getAttribute('href')?.match(/\/status\/(\d+)/)?.[1];
}
