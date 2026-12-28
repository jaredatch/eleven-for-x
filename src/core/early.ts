/**
 * The height of a folded post from the moment X's new client puts it (back) in the page.
 *
 * X measures a row while it is still adding it, before anything of Eleven's runs, and places the
 * rows below by that: a folded post would count at its full height, and the page would jump for a
 * frame. So a stylesheet of Eleven's names the posts known to be folded. Its rules are only for
 * posts `regroup` (collapse.ts) hasn't met: from there on core.css draws them, so whatever is
 * wrong or out of date here can't keep a post from showing.
 */

/** What is there to see of a treated post: its line, nothing, or a label strip above it. */
export type Early = 'line' | 'gone' | 'label';

/** Combined early shape when Catch-up's divider also sits on a visible or collapsed post. */
type Shape = Early | 'marker' | 'line+marker' | 'label+marker';

const declarations: Record<Shape, string> = {
  line: 'box-sizing:border-box;height:var(--eleven-line-height);min-height:0;padding:0;overflow:hidden',
  gone: 'display:none!important',
  label: 'padding-top:calc(var(--spacing-vertical,12px) + var(--eleven-tag-height))',
  marker: 'padding-top:calc(var(--spacing-vertical,12px) + var(--eleven-marker-height))',
  'line+marker':
    'box-sizing:border-box;height:calc(var(--eleven-line-height) + var(--eleven-marker-height));min-height:0;padding:0;padding-top:var(--eleven-marker-height);overflow:hidden',
  'label+marker':
    'padding-top:calc(var(--spacing-vertical,12px) + var(--eleven-marker-height) + var(--eleven-tag-height))',
};

let style: HTMLStyleElement | undefined;
/** The address and shape behind each rule, in the order of the rules in the sheet. */
let rules: { href: string; shape: Shape }[] = [];
/** The last map of folded/labelled posts from collapse.ts. */
let folded: ReadonlyMap<string, Early> = new Map();
/** The address of the post currently carrying Catch-up's divider, if any. */
let marker: string | undefined;

const POST = '[role="article"][data-href]:not([data-eleven-met])';

/** Marks every post on the page (or just `el`) as met: the rules are done with it. */
export function meet(el?: HTMLElement) {
  if (el) {
    if (el.matches(POST)) el.dataset.elevenMet = '';
    return;
  }
  for (const post of document.querySelectorAll<HTMLElement>(POST)) post.dataset.elevenMet = '';
}

/** The sheet, empty if it is new or X's code took it out of the page (which loses its rules). */
function sheet(): CSSStyleSheet | null {
  if (!style?.isConnected || style.sheet?.cssRules.length !== rules.length) {
    style?.remove();
    // Made the way classes.ts makes its own. The text matters: a browser holds a <style> without
    // any to the page's CSP, not the extension's.
    style = Object.assign(document.createElement('style'), {
      id: 'eleven-early',
      textContent: '/**/',
    });
    document.documentElement.append(style);
    rules = [];
  }
  return style.sheet;
}

/** Combines folded/labelled shapes with Catch-up's divider and updates the stylesheet in place. */
function sync() {
  const combined = new Map<string, Shape>();
  for (const [href, shape] of folded) {
    // A hidden post ('gone') never carries Catch-up's divider on the new client.
    combined.set(href, href === marker && shape !== 'gone' ? `${shape}+marker` : shape);
  }
  if (marker && !combined.has(marker)) combined.set(marker, 'marker');

  if (!combined.size) {
    style?.remove();
    style = undefined;
    rules = [];
    return;
  }
  const css = sheet();
  if (!css) return;
  for (let i = rules.length - 1; i >= 0; i--) {
    const rule = rules[i];
    if (!rule || combined.get(rule.href) === rule.shape) continue;
    css.deleteRule(i);
    rules.splice(i, 1);
  }
  const there = new Set(rules.map(({ href }) => href));
  for (const [href, shape] of combined) {
    // The whole address, so no other post can match. One with anything in it that would need
    // escaping isn't a post's as X writes them, and gets no rule.
    if (there.has(href) || !/^\/\w+\/status\/\d+[\w/?=&.-]*$/.test(href)) continue;
    const selector = `html.eleven [role="article"][data-href="${href}"]:not([data-eleven-met])`;
    css.insertRule(`${selector}{${declarations[shape]}}`, rules.length);
    rules.push({ href, shape });
  }
}

/** Brings the rules in line with `next`, by address, touching only those that changed. */
export function setEarly(next: ReadonlyMap<string, Early>) {
  folded = new Map(next);
  sync();
}

/** Reserves room for Catch-up's divider on the post at `href`, composing with any fold or label. */
export function setEarlyMarker(href: string | undefined) {
  marker = href;
  sync();
}
