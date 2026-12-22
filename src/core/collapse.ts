/**
 * Collapses a post to a one-line placeholder the reader can click to expand, or hides it
 * outright. Only attributes are set on X's node, the "post element" of x/page.ts (the timeline
 * cell on X's old client, the post itself on the new one); core.css draws the placeholder and
 * closes the gap. Either one shortens the feed, which makes X's infinite scroll fetch faster:
 * features that use this declare `pace` from page() (see page/pace.ts).
 *
 * Under a post, a run of collapsed replies becomes one line ("18 replies collapsed · show"):
 * the first post of the run draws it and the rest take no room. Clicking it brings back the
 * individual lines, each with its reason.
 *
 * Also under a post, the replies that answer a collapsed or hidden reply go with it (`hideAnswers`):
 * an answer to something the reader isn't shown reads as noise, and its thread line leads nowhere.
 *
 * An ad is never treated, hidden as an answer, or part of a run.
 *
 * A post X mounts again is a new node without attributes, so features treat it again from
 * `watch`. That runs in the microtask after X's code adds the row, and grouping in one right
 * behind it: after anything X measures while it is still adding the row, before the browser lays
 * out the page and tells X's ResizeObserver the row's size.
 *
 * Everything treated is also logged, so the settings panel can list what was filtered and why,
 * and bring a post back, and counted for the running totals there (core/stats.ts).
 */

import { type Part, xPage } from '../x/page.ts';
import { countFiltered } from './stats.ts';
import { getTweet } from './tweets.ts';

export type Treatment = 'show' | 'collapse' | 'hide';

/** The treatments as the choices of an option or a control. */
export const treatmentChoices = [
  { value: 'show', label: 'Show' },
  { value: 'collapse', label: 'Collapse' },
  { value: 'hide', label: 'Hide' },
] as const satisfies readonly { value: Treatment; label: string }[];

const expanded = new Set<string>();

/** A post a feature collapsed or hid since the page loaded, for the panel's list. */
export interface Filtered {
  id: string;
  owner: string;
  /** Why, as the collapsed line words it: "@x · flagged as spam". */
  label: string;
  /** The reader has it back, from the list or from its collapsed line. */
  shown: boolean;
}

/** Tweet id → what filtered it, oldest first. */
const log = new Map<string, Omit<Filtered, 'shown'>>();
/** Tweets the reader restored from the list: no feature treats them again. */
const restored = new Set<string>();

export function filtered(): Filtered[] {
  return [...log.values()].map((entry) => ({
    ...entry,
    shown: isShown(entry.id),
  }));
}

/** Whether the reader has a filtered post back, from the list or from its collapsed line. */
export const isShown = (id: string) => restored.has(id) || expanded.has(id);

const shownListeners = new Set<(id: string) => void>();

/** Calls `callback` whenever the reader brings a post back, on the page at the time or not. */
export function onShown(callback: (id: string) => void) {
  shownListeners.add(callback);
  return () => shownListeners.delete(callback);
}

function shown(id: string) {
  showContext(id);
  for (const listener of shownListeners) listener(id);
}

/** Shows a filtered post again, for good: now if it is on the page, and whenever X mounts it. */
export function restore(id: string) {
  restored.add(id);
  for (const el of document.querySelectorAll<HTMLElement>(`[data-eleven-for="${id}"]`)) {
    release(el, el.dataset.elevenCollapsed ?? el.dataset.elevenHidden ?? '');
  }
  shown(id);
}

/** Brings back the posts hidden along with post `id` (see `treat`'s `under`). */
function showContext(id: string) {
  for (const el of document.querySelectorAll<HTMLElement>(`[data-eleven-under="${id}"]`)) {
    release(el, el.dataset.elevenHidden ?? '');
  }
}
let listening = false;

/** Runs shorter than this stay as individual lines: their reasons are worth more than the room. */
const GROUP_MIN = 3;

/** Tweet id of the post drawing a group's line → the tweets in that group. */
const groups = new Map<string, string[]>();
/** Tweets whose group the reader opened back into individual lines. */
const ungrouped = new Set<string>();
let regrouping = false;

/** Whether a post shows as a collapsed line (or would, if it weren't folded into a group). */
const collapsed = (el: HTMLElement) =>
  el.dataset.elevenCollapsed !== undefined && el.dataset.elevenOpen === undefined;

/** Whether a post is an ad, by X's data or by the page. */
const isAd = (el: HTMLElement, id: string) => !!getTweet(id)?.promoted || xPage().isAd(el);

function setGroup(el: HTMLElement, label?: string, grouped = false) {
  if (label === undefined) delete el.dataset.elevenGroup;
  else if (el.dataset.elevenGroup !== label) el.dataset.elevenGroup = label;
  if (!grouped) delete el.dataset.elevenGrouped;
  else if (el.dataset.elevenGrouped === undefined) el.dataset.elevenGrouped = '';
}

function applyRun(run: HTMLElement[]) {
  const ids = run.map((el) => el.dataset.elevenFor ?? '');
  if (run.length < GROUP_MIN || ids.some((id) => ungrouped.has(id))) {
    for (const el of run) setGroup(el);
    return;
  }
  // The first mounted post draws the line. The rest sit at its bottom edge with no height (1px a
  // row on the new client), so X mounts and unmounts them together with it.
  groups.set(ids[0] ?? '', ids);
  run.forEach((el, i) => {
    if (i === 0) setGroup(el, `${run.length} replies collapsed · show`);
    else setGroup(el, undefined, true);
  });
}

/** The owner of posts hidden because the post they answer is: no feature's, so none releases it. */
const ANSWERS = 'answers';

/**
 * On a post's page, hides the replies under a collapsed or hidden one that answer it (and the
 * answers to those), for as long as it stays that way: X puts a thread's posts one after
 * another. The post the page is about, an ad and the reader's own replies stay, and so does
 * everything below one of those. A reply from someone the reader follows goes too: without the
 * post it answers it says little, and it is one click away.
 *
 * Sets attributes directly: `treat` and `release` would schedule this pass again.
 */
function hideAnswers(parts: Part[], onStatus: boolean) {
  const about = location.pathname.match(/\/status\/(\d+)/)?.[1];
  const viewer = xPage().viewer();
  /** The treated post the ones below may answer, and the posts hidden under it so far. */
  let root: string | undefined;
  const chain = new Set<string>();
  for (const { el } of parts) {
    const mine = el.dataset.elevenHidden === ANSWERS;
    const treated = collapsed(el) || el.dataset.elevenHidden !== undefined;
    if (treated && !mine) {
      chain.clear();
      // A post hidden as context for another (`under`) is not one to answer.
      root = el.dataset.elevenUnder === undefined ? el.dataset.elevenFor : undefined;
      if (root) chain.add(root);
      continue;
    }
    const id = onStatus && root ? xPage().idOf(el) : undefined;
    const post = id ? getTweet(id) : undefined;
    if (
      root &&
      post?.replyToId &&
      chain.has(post.replyToId) &&
      (mine || el.dataset.elevenCollapsed === undefined) &&
      post.id !== about &&
      post.handle.toLowerCase() !== viewer &&
      !restored.has(post.id) &&
      !isAd(el, post.id)
    ) {
      chain.add(post.id);
      if (!mine || el.dataset.elevenUnder !== root) {
        el.dataset.elevenFor = post.id;
        el.dataset.elevenUnder = root;
        el.dataset.elevenHidden = ANSWERS;
      }
      continue;
    }
    root = undefined;
    chain.clear();
    if (mine) {
      delete el.dataset.elevenFor;
      delete el.dataset.elevenUnder;
      delete el.dataset.elevenHidden;
    }
  }
}

function regroup() {
  regrouping = false;
  groups.clear();
  const onStatus = document.documentElement.dataset.elevenRoute === 'status';
  for (const parts of xPage().timelines()) {
    hideAnswers(parts, onStatus);
    groupRuns(parts, onStatus);
  }
}

function groupRuns(parts: Part[], onStatus: boolean) {
  let run: HTMLElement[] = [];
  const end = () => {
    if (run.length) applyRun(run);
    run = [];
  };
  for (const { el, kind } of parts) {
    if (onStatus && collapsed(el)) {
      run.push(el);
      continue;
    }
    setGroup(el);
    // Hidden posts and the empty cells X puts between replies take no room, so they don't
    // break a run. Anything else does.
    if (el.dataset.elevenHidden === undefined && kind !== 'gap') end();
  }
  end();
}

/** Regroups once the feature that is treating posts has finished its pass, before paint. */
function scheduleRegroup() {
  if (regrouping) return;
  regrouping = true;
  queueMicrotask(regroup);
}

function listen() {
  if (listening) return;
  listening = true;
  // X unmounting the post that draws a group's line hands the line to the next one. On the new
  // client what leaves is a row with the posts in it, and a folded post's row can leave before
  // the ones holding its answers do, so there any treated post leaving counts.
  new MutationObserver((mutations) => {
    for (const { removedNodes } of mutations) {
      for (const node of removedNodes) {
        if (!(node instanceof Element)) continue;
        const left = xPage().client === 'new' ? '[data-eleven-for]' : '[data-eleven-group]';
        if (node.matches(left) || node.querySelector(left)) scheduleRegroup();
      }
    }
  }).observe(document, { childList: true, subtree: true });
  // Capture phase, so expanding a placeholder doesn't also open the post underneath.
  document.addEventListener(
    'click',
    (event) => {
      const el = (event.target as Element | null)?.closest?.<HTMLElement>(
        '[data-eleven-collapsed]:not([data-eleven-open])',
      );
      if (!el) return;
      event.preventDefault();
      event.stopPropagation();
      const group = el.dataset.elevenGroup !== undefined && groups.get(el.dataset.elevenFor ?? '');
      if (group) {
        for (const id of group) ungrouped.add(id);
      } else {
        el.setAttribute('data-eleven-open', '');
        if (el.dataset.elevenFor) {
          expanded.add(el.dataset.elevenFor);
          shown(el.dataset.elevenFor);
        }
      }
      scheduleRegroup();
    },
    true,
  );
}

/**
 * Applies a treatment to a post element on behalf of `owner` (a feature id). Returns whether it
 * is now collapsed or hidden for `owner`. An ad never is.
 *
 * `under` is for a post that is only there as context for another one (the post a reply answers):
 * the id of that other post. The post is hidden for as long as that post is collapsed or hidden,
 * comes back when the reader shows it, and isn't logged as filtered in its own right.
 */
export function treat(
  el: HTMLElement,
  owner: string,
  treatment: Treatment,
  label: string,
  tweetId: string,
  under?: string,
): boolean {
  scheduleRegroup();
  if (treatment === 'show' || isAd(el, tweetId)) {
    release(el, owner);
    return false;
  }
  const current = el.dataset.elevenCollapsed ?? el.dataset.elevenHidden;
  if (current && current !== owner) return false; // Another feature got here first.
  listen();
  release(el, owner);
  if (restored.has(tweetId)) return false;
  if (under !== undefined) {
    if (restored.has(under) || expanded.has(under)) return false;
    el.dataset.elevenFor = tweetId;
    el.dataset.elevenUnder = under;
    el.dataset.elevenHidden = owner;
    return true;
  }
  countFiltered(owner, tweetId);
  log.set(tweetId, { id: tweetId, owner, label: label.replace(/ · show$/, '') });
  el.dataset.elevenFor = tweetId;
  if (treatment === 'hide') {
    el.dataset.elevenHidden = owner;
  } else {
    el.dataset.elevenCollapsed = owner;
    el.dataset.elevenLabel = label;
    if (expanded.has(tweetId)) el.setAttribute('data-eleven-open', '');
  }
  return true;
}

/** Removes `owner`'s treatment from a post. */
export function release(el: HTMLElement, owner: string) {
  scheduleRegroup();
  if (el.dataset.elevenCollapsed !== owner && el.dataset.elevenHidden !== owner) return;
  for (const name of [
    'elevenCollapsed',
    'elevenHidden',
    'elevenLabel',
    'elevenFor',
    'elevenOpen',
    'elevenUnder',
  ]) {
    delete el.dataset[name];
  }
}

/** Removes every treatment `owner` applied, e.g. when its feature is switched off. */
export function releaseAll(owner: string) {
  for (const [id, entry] of log) if (entry.owner === owner) log.delete(id);
  for (const el of document.querySelectorAll<HTMLElement>(
    `[data-eleven-collapsed="${owner}"], [data-eleven-hidden="${owner}"]`,
  )) {
    release(el, owner);
  }
}
