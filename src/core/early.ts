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

const declarations: Record<Early, string> = {
  line: 'box-sizing:border-box;height:var(--eleven-line-height);min-height:0;padding:0;overflow:hidden',
  gone: 'display:none!important',
  label: 'padding-top:calc(var(--spacing-vertical,12px) + var(--eleven-tag-height))',
};

let style: HTMLStyleElement | undefined;
/** The address and shape behind each rule, in the order of the rules in the sheet. */
let rules: { href: string; shape: Early }[] = [];

const POST = '[role="article"][data-href]:not([data-eleven-met])';

/** Marks every post on the page as met: the rules are done with it. */
export function meet() {
  for (const el of document.querySelectorAll<HTMLElement>(POST)) el.dataset.elevenMet = '';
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

/** Brings the rules in line with `folded`, by address, touching only those that changed. */
export function setEarly(folded: ReadonlyMap<string, Early>) {
  if (!folded.size) {
    style?.remove();
    style = undefined;
    rules = [];
    return;
  }
  const css = sheet();
  if (!css) return;
  for (let i = rules.length - 1; i >= 0; i--) {
    const rule = rules[i];
    if (!rule || folded.get(rule.href) === rule.shape) continue;
    css.deleteRule(i);
    rules.splice(i, 1);
  }
  const there = new Set(rules.map(({ href }) => href));
  for (const [href, shape] of folded) {
    // The whole address, so no other post can match. One with anything in it that would need
    // escaping isn't a post's as X writes them, and gets no rule.
    if (there.has(href) || !/^\/\w+\/status\/\d+[\w/?=&.-]*$/.test(href)) continue;
    const selector = `html.eleven [role="article"][data-href="${href}"]:not([data-eleven-met])`;
    css.insertRule(`${selector}{${declarations[shape]}}`, rules.length);
    rules.push({ href, shape });
  }
}
