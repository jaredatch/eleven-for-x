/**
 * Collapses a post to a one-line placeholder the reader can click to expand, or hides it
 * outright. Only attributes are set on X's node, the "post element" of x/page.ts (the timeline
 * cell on X's old client, the post itself on the new one); core.css draws the placeholder and
 * closes the gap. Either one shortens the feed, which makes X's infinite scroll fetch faster:
 * features that use this declare `pace` from page() (see page/pace.ts).
 *
 * Under a post, a run of collapsed replies becomes one line ("18 replies collapsed · show"):
 * one post of the run draws it and the rest take no room (runs.ts). Clicking it brings back the
 * individual lines, each with its reason.
 *
 * Also under a post, the replies that answer a collapsed or hidden reply go with it (`hideAnswers`):
 * an answer to something the reader isn't shown reads as noise, and its thread line leads nowhere.
 *
 * X's new client mounts and unmounts rows one by one, so there Eleven remembers what is folded,
 * into which run and under which reply (`folds`, runs.ts, `answers`): a row leaving or coming
 * back never changes the height of another. X's old client keeps all of that mounted together,
 * and nothing is remembered.
 *
 * An ad is never treated, hidden as an answer, or part of a run.
 *
 * A post X mounts again is a new node without attributes, so features treat it again from
 * `watch`. That runs in the microtask after X's code adds the row, and grouping in one right
 * behind it: before the browser paints, but after X has measured the row, which is why its height
 * is known ahead (early.ts).
 *
 * Everything treated is also logged, so the settings panel can list what was filtered and why,
 * and bring a post back, and counted for the running totals there (core/stats.ts).
 */

import { type Part, xPage } from '../x/page.ts';
import { recheck } from './dom.ts';
import { type Early, meet, setEarly } from './early.ts';
import { arrange, forgetRuns, openRun, pruneRuns, type Run, runOf, splitRun } from './runs.ts';
import { countFiltered } from './stats.ts';
import { getTweet, type TweetMeta } from './tweets.ts';

export type Treatment = 'show' | 'label' | 'collapse' | 'hide';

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

/** Data-only check registered by a filter for whether it would fold post `id` on this page. */
export type FilterJudge = (id: string) => boolean;

const judges = new Map<string, FilterJudge>();

/**
 * Registers a filter's data-only check for whether it would collapse or hide post `id` on the
 * current page. Used when another feature needs the verdict for posts X has not mounted yet.
 */
export function registerJudge(owner: string, judge: FilterJudge): () => void {
  judges.set(owner, judge);
  return () => {
    if (judges.get(owner) === judge) judges.delete(owner);
  };
}

/** Whether any running filter would fold post `id` now, and the reader has not brought it back. */
export function wouldFold(id: string): boolean {
  if (isShown(id)) return false;
  for (const judge of judges.values()) if (judge(id)) return true;
  return false;
}

export interface SkipOptions {
  fold: (id: string) => boolean;
  shown: (id: string) => boolean;
  post: (id: string) => Pick<TweetMeta, 'id' | 'handle' | 'replyToId' | 'promoted'> | undefined;
  about?: string;
  viewer?: string;
}

/**
 * Which posts in one reply module to leave out: any post a filter would fold, and the answers
 * under it (mirroring `hideAnswers`). The focal post, ads, shown/restored posts, and the reader's
 * own replies stay, and so does everything below one of the reader's replies.
 */
export function skippedInModule(ids: readonly string[], opts: SkipOptions): string[] {
  const skipped: string[] = [];
  let root: string | undefined;
  const chain = new Set<string>();
  const viewer = opts.viewer?.toLowerCase();

  for (const id of ids) {
    const meta = opts.post(id);
    if (opts.fold(id)) {
      skipped.push(id);
      chain.clear();
      root = id;
      chain.add(id);
      continue;
    }
    if (
      root &&
      meta?.replyToId &&
      chain.has(meta.replyToId) &&
      meta.id !== opts.about &&
      meta.handle.toLowerCase() !== viewer &&
      !opts.shown(id) &&
      !meta.promoted
    ) {
      skipped.push(id);
      chain.add(id);
      continue;
    }
    root = undefined;
    chain.clear();
  }
  return skipped;
}

/** Which posts across reply modules on the current page would be folded or hidden as answers. */
export function skippedReplies(modules: readonly (readonly string[])[], about?: string): string[] {
  const opts: SkipOptions = {
    fold: wouldFold,
    shown: isShown,
    post: getTweet,
    about,
    viewer: xPage().viewer(),
  };
  return modules.flatMap((ids) => skippedInModule(ids, opts));
}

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
    release(
      el,
      el.dataset.elevenCollapsed ?? el.dataset.elevenHidden ?? el.dataset.elevenLabelled ?? '',
    );
  }
  shown(id);
  scheduleRegroup();
}

/** Brings back the posts hidden along with post `id` (see `treat`'s `under`). */
function showContext(id: string) {
  for (const el of document.querySelectorAll<HTMLElement>(`[data-eleven-under="${id}"]`)) {
    release(el, el.dataset.elevenHidden ?? '');
  }
}
let listening = false;

/**
 * What is folded now, on the page or scrolled away from it: tweet id → by whom, and whether as a
 * line. Kept by `regroup` once features are done with their pass, so a post they release and
 * treat again never leaves it. Not posts hidden with another one (`under`, answers).
 */
const folds = new Map<string, { owner: string; line: boolean }>();
/** What is labelled now, on the page or scrolled away: tweet id → by whom (for early.ts only). */
const labels = new Map<string, string>();
/** Reply hidden because the post it answers is folded → that post. */
const answers = new Map<string, string>();
/** Posts whose treatment was stripped: rechecked once the current pass finishes. */
const freed = new Set<HTMLElement>();
/** Every post met on this page: its address, and the place of its row in the list. */
const met = new Map<string, { href?: string; at?: string }>();
/** The posts mounted at the last pass. */
let mounted = new Set<string>();
/** The page all of that is about. */
let where = '';
let regrouping = false;

/** Whether a post is folded now: treated, and not shown again by the reader. */
const folded = (id: string) => folds.has(id) && !expanded.has(id) && !restored.has(id);

function forget() {
  folds.clear();
  labels.clear();
  answers.clear();
  met.clear();
  mounted = new Set();
  forgetRuns();
}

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
  const page = xPage();
  const about = statusId();
  const viewer = page.viewer();
  /** The treated post the ones below may answer, and the posts hidden under it so far. */
  let root: string | undefined;
  const chain = new Set<string>();
  for (const { el } of parts) {
    const mine = el.dataset.elevenHidden === ANSWERS;
    const treated = collapsed(el) || el.dataset.elevenHidden !== undefined;
    const id = onStatus && (root || answers.size) ? page.idOf(el) : undefined;
    const post = id ? getTweet(id) : undefined;
    const known = id ? answers.get(id) : undefined;
    // Known to answer a folded post, which may have scrolled away. A feature that got to the
    // reply first when it came back doesn't change that.
    const under = id && known && folded(known) && !expanded.has(id) ? known : undefined;
    if (treated && !mine && !under) {
      chain.clear();
      // A post hidden as context for another (`under`) is not one to answer.
      root = el.dataset.elevenUnder === undefined ? el.dataset.elevenFor : undefined;
      if (root) chain.add(root);
      continue;
    }
    const answersRoot =
      root &&
      post?.replyToId &&
      chain.has(post.replyToId) &&
      (mine || el.dataset.elevenCollapsed === undefined)
        ? root
        : undefined;
    const to = under ?? answersRoot;
    if (
      to &&
      post &&
      post.id !== about &&
      post.handle.toLowerCase() !== viewer &&
      !restored.has(post.id) &&
      !isAd(el, post.id)
    ) {
      if (root !== to) chain.clear();
      root = to;
      chain.add(to).add(post.id);
      answers.set(post.id, to);
      folds.delete(post.id);
      if (!mine || el.dataset.elevenUnder !== to) {
        strip(el);
        el.dataset.elevenFor = post.id;
        el.dataset.elevenUnder = to;
        el.dataset.elevenHidden = ANSWERS;
      }
      continue;
    }
    root = undefined;
    chain.clear();
    if (id) answers.delete(id);
    if (mine) {
      strip(el);
      freed.add(el);
    }
  }
}

const statusId = () => location.pathname.match(/\/status\/(\d+)/)?.[1];

/** Brings what is remembered in line with the page, or starts over. Returns what is mounted. */
function takeStock(lists: Part[][]) {
  const page = xPage();
  // A photo opened over a post has an address of its own; it is still that post's page.
  const here = statusId() ?? location.pathname;
  if (page.client === 'old' || here !== where) forget();
  where = here;

  const now = new Set<string>();
  if (page.client === 'new') {
    let moved = false;
    const posts = lists.flat().filter(({ kind }) => kind === 'post');
    for (const { el, at } of posts) {
      const id = page.idOf(el);
      if (!id) continue;
      now.add(id);
      const last = met.get(id);
      moved ||= last?.at !== undefined && last.at !== at;
      met.set(id, { href: el.dataset.href, at });
    }
    // X sorted the replies again, or put one in or took one out: the order runs and answers were
    // met in may be wrong for the rows that aren't mounted, and could leave a run without its line.
    if (moved) {
      forgetRuns();
      answers.clear();
      for (const [id, post] of met) if (!now.has(id)) post.at = undefined;
    }
  }

  for (const { el } of lists.flat()) {
    const {
      elevenFor: id,
      elevenCollapsed,
      elevenHidden,
      elevenLabelled,
      elevenUnder,
    } = el.dataset;
    const owner = elevenCollapsed ?? elevenHidden;
    if (id && owner && elevenUnder === undefined) {
      folds.set(id, { owner, line: elevenCollapsed !== undefined });
      labels.delete(id);
    } else {
      const postId = page.idOf(el) ?? '';
      if (owner !== ANSWERS) folds.delete(postId);
      if (id && elevenLabelled) labels.set(id, elevenLabelled);
      else if (postId) labels.delete(postId);
    }
  }
  return now;
}

/** Asks running features to look again at elements whose treatment was just stripped. */
function recheckFreed(): boolean {
  if (!freed.size) return false;
  const pending = [...freed];
  freed.clear();
  let checked = false;
  for (const el of pending) {
    if (
      el.isConnected &&
      el.dataset.elevenCollapsed === undefined &&
      el.dataset.elevenHidden === undefined &&
      el.dataset.elevenLabelled === undefined
    ) {
      recheck(el);
      checked = true;
    }
  }
  return checked;
}

function regroup() {
  try {
    recheckFreed();
    const onStatus = document.documentElement.dataset.elevenRoute === 'status';
    const lists = xPage().timelines();
    let now = takeStock(lists);
    for (const parts of lists) hideAnswers(parts, onStatus);
    // An answer revealed when its parent opened may still belong to another feature (e.g. a label).
    if (recheckFreed()) {
      now = takeStock(lists);
      for (const parts of lists) hideAnswers(parts, onStatus);
    }
    pruneRuns((id) => folded(id) && folds.get(id)?.line === true);
    for (const parts of lists) groupRuns(parts, onStatus);
    mounted = now;
    nameLines();
    setEarly(foldedShapes());
    meet();
  } finally {
    regrouping = false;
  }
}

/** What there is to see of each treated post, on the page or not, by its address. */
function foldedShapes(): Map<string, Early> {
  const shapes = new Map<string, Early>();
  const add = (id: string, shape: Early) => {
    const href = met.get(id)?.href;
    if (href) shapes.set(href, shape);
  };
  for (const id of labels.keys()) if (!isShown(id)) add(id, 'label');
  for (const [id, { line }] of folds) {
    const run = runOf(id);
    if (folded(id)) add(id, line && (!run || run.leader === id) ? 'line' : 'gone');
  }
  for (const [id, root] of answers) if (folded(root)) add(id, 'gone');
  return shapes;
}

function groupRuns(parts: Part[], onStatus: boolean) {
  const idOf = (el: HTMLElement) => el.dataset.elevenFor ?? '';
  const stretches: HTMLElement[][] = [];
  let stretch: HTMLElement[] | undefined;
  for (const { el, kind } of parts) {
    if (onStatus && collapsed(el)) {
      if (!stretch) {
        stretch = [];
        stretches.push(stretch);
      }
      stretch.push(el);
      continue;
    }
    setGroup(el);
    // Hidden posts and the empty cells X puts between replies take no room, so they don't
    // break a run. Anything else does.
    if (el.dataset.elevenHidden === undefined && kind !== 'gap') stretch = undefined;
  }

  // A run remembered as one that something showing now stands in the middle of.
  const above = new Set<Run>();
  for (const ids of stretches.map((els) => els.map(idOf))) {
    for (const id of ids) {
      const run = runOf(id);
      if (run && above.delete(run)) splitRun(id);
    }
    for (const id of ids) {
      const run = runOf(id);
      if (run) above.add(run);
    }
  }

  for (const els of stretches) {
    arrange(els.map(idOf), (id) => mounted.has(id));
    for (const el of els) {
      const run = runOf(idOf(el));
      if (run?.leader === idOf(el)) setGroup(el, `${run.ids.length} replies collapsed · show`);
      else setGroup(el, undefined, run !== undefined);
    }
  }
}

/**
 * On the new client a folded line is the post itself, which can take focus: a screen reader would
 * read out the post that isn't shown, because X names it after its parts (`aria-labelledby`). It
 * gets the line's words instead, and X's attribute back as it was when the post is shown.
 */
function nameLines() {
  for (const el of document.querySelectorAll<HTMLElement>(
    '[role="article"][data-eleven-collapsed], [data-eleven-labelledby]',
  )) {
    const theirs = el.getAttribute('aria-labelledby');
    const ours = el.dataset.elevenLabelledby !== undefined;
    if (collapsed(el) && el.dataset.elevenGrouped === undefined) {
      // Named some other way than X's posts are: left alone.
      if (!ours && (theirs === null || el.hasAttribute('aria-label'))) continue;
      if (theirs !== null) {
        el.dataset.elevenLabelledby = theirs;
        el.removeAttribute('aria-labelledby');
      }
      el.setAttribute('aria-label', el.dataset.elevenGroup ?? el.dataset.elevenLabel ?? '');
    } else if (ours) {
      if (theirs === null) el.setAttribute('aria-labelledby', el.dataset.elevenLabelledby ?? '');
      el.removeAttribute('aria-label');
      delete el.dataset.elevenLabelledby;
    }
  }
}

/** Regroups once the feature that is treating posts has finished its pass, before paint. */
function scheduleRegroup() {
  listen();
  if (regrouping) return;
  regrouping = true;
  queueMicrotask(regroup);
}

const LINE = '[data-eleven-collapsed]:not([data-eleven-open])';

/** Opens a collapsed line: a run's into its individual lines, a post's into the post. */
function open(el: HTMLElement) {
  const id = el.dataset.elevenFor;
  const run = id && el.dataset.elevenGroup !== undefined ? runOf(id) : undefined;
  if (run) openRun(run);
  else {
    el.setAttribute('data-eleven-open', '');
    if (id) {
      expanded.add(id);
      shown(id);
    }
  }
  scheduleRegroup();
}

function listen() {
  if (listening) return;
  listening = true;
  // X unmounting the post that draws a group's line hands the line to the next one on the old
  // client. On the new one what leaves is a row with the posts in it, and one that comes back can
  // be remembered as folded with a post no feature is about to treat.
  new MutationObserver((mutations) => {
    for (const { type, target, addedNodes, removedNodes } of mutations) {
      if (type === 'attributes') {
        // X put another post in the same element: whatever is on it was about the last one, and
        // features only look at an element once unless told to.
        if (!(target instanceof HTMLElement) || !target.matches(xPage().post)) continue;
        strip(target);
        recheck(target);
        scheduleRegroup();
        continue;
      }
      const { client, post } = xPage();
      const holds = (node: Node, selector: string) =>
        node instanceof Element && (node.matches(selector) || !!node.querySelector(selector));
      const left = client === 'new' ? '[data-eleven-for]' : '[data-eleven-group]';
      if (
        [...removedNodes].some((node) => holds(node, left)) ||
        (client === 'new' && [...addedNodes].some((node) => holds(node, post)))
      ) {
        scheduleRegroup();
      }
    }
  }).observe(document, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ['data-href'],
  });
  // Capture phase, so expanding a placeholder doesn't also open the post underneath.
  document.addEventListener(
    'click',
    (event) => {
      const el = (event.target as Element | null)?.closest?.<HTMLElement>(LINE);
      if (!el) return;
      event.preventDefault();
      event.stopPropagation();
      open(el);
    },
    true,
  );
  // A line has the focus only on the new client, where it is the post itself: Enter would be
  // X's, and open the post's page. On window, to be ahead of listeners X has on the document.
  let pressed: EventTarget | null = null;
  window.addEventListener(
    'keydown',
    (event) => {
      const { target, key } = event;
      if ((key !== 'Enter' && key !== ' ') || !(target instanceof HTMLElement)) return;
      if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
      // Held down, the key goes on after the line has opened.
      const held = event.repeat && target === pressed;
      if (!held && !target.matches(LINE)) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (event.repeat) return;
      pressed = target;
      open(target);
    },
    true,
  );
}

/**
 * Applies a treatment to a post element on behalf of `owner` (a feature id). Returns whether it
 * is now labelled, collapsed or hidden for `owner`. An ad never is.
 *
 * A `'label'` marks the post and leaves it whole: it is not logged, counted, grouped, or hidden
 * with its answers, and a later feature that collapses or hides the post replaces it.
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
  if (treatment === 'label') {
    const labelled = el.dataset.elevenLabelled;
    if (labelled && labelled !== owner) return false;
    release(el, owner);
    if (restored.has(tweetId) || expanded.has(tweetId)) return false;
    freed.delete(el);
    el.dataset.elevenFor = tweetId;
    el.dataset.elevenLabelled = owner;
    el.dataset.elevenLabel = label;
    return true;
  }
  release(el, owner);
  if (restored.has(tweetId) || (treatment === 'hide' && expanded.has(tweetId))) return false;
  if (under !== undefined) {
    if (restored.has(under) || expanded.has(under)) return false;
    strip(el); // Replaces any label from another feature.
    freed.delete(el);
    el.dataset.elevenFor = tweetId;
    el.dataset.elevenUnder = under;
    el.dataset.elevenHidden = owner;
    return true;
  }
  strip(el); // Replaces any label from another feature.
  freed.delete(el);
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
  if (
    el.dataset.elevenCollapsed === owner ||
    el.dataset.elevenHidden === owner ||
    el.dataset.elevenLabelled === owner
  ) {
    strip(el);
    freed.add(el);
  }
}

/** Takes a treatment off a post, whoever's it is. */
function strip(el: HTMLElement) {
  for (const name of [
    'elevenCollapsed',
    'elevenHidden',
    'elevenLabelled',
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
  for (const [id, fold] of folds) if (fold.owner === owner) folds.delete(id);
  for (const [id, by] of labels) if (by === owner) labels.delete(id);
  scheduleRegroup();
  for (const el of document.querySelectorAll<HTMLElement>(
    `[data-eleven-collapsed="${owner}"], [data-eleven-hidden="${owner}"], [data-eleven-labelled="${owner}"]`,
  )) {
    release(el, owner);
  }
}

/**
 * Hides a post element for an active view without logging, counting, or touching any filter's
 * attributes underneath. An ad is never hidden.
 */
export function setAside(el: HTMLElement, owner: string, tweetId: string): boolean {
  if (isAd(el, tweetId)) {
    clearAside(el, owner);
    return false;
  }
  const current = el.dataset.elevenAside;
  if (current && current !== owner) return false;
  el.dataset.elevenAside = owner;
  return true;
}

/** Removes `owner`'s aside mark from a post element. */
export function clearAside(el: HTMLElement, owner: string) {
  if (el.dataset.elevenAside === owner) delete el.dataset.elevenAside;
}
