/**
 * Collapses a timeline cell to a one-line placeholder the reader can click to expand, or hides
 * it outright. Only attributes are set on X's node; core.css draws the placeholder. Either one
 * shortens the feed, which makes X's infinite scroll fetch faster: features that use this declare
 * `pace` from page() (see page/pace.ts).
 *
 * Under a post, a run of collapsed replies becomes one line ("18 replies collapsed · show"):
 * the first cell of the run draws it and the rest take no room. Clicking it brings back the
 * individual lines, each with its reason.
 *
 * Also under a post, the replies that answer a collapsed or hidden reply go with it (`hideAnswers`):
 * an answer to something the reader isn't shown reads as noise, and its thread line leads nowhere.
 *
 * Everything treated is also logged, so the settings panel can list what was filtered and why,
 * and bring a post back, and counted for the running totals there (core/stats.ts).
 */

import { sel, viewerHandle } from '../x/selectors.ts';
import { tweetIdOf } from './dom.ts';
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
    shown: restored.has(entry.id) || expanded.has(entry.id),
  }));
}

/** Shows a filtered post again, for good: now if it is on the page, and whenever X mounts it. */
export function restore(id: string) {
  restored.add(id);
  for (const cell of document.querySelectorAll<HTMLElement>(`[data-eleven-for="${id}"]`)) {
    release(cell, cell.dataset.elevenCollapsed ?? cell.dataset.elevenHidden ?? '');
  }
  showContext(id);
}

/** Brings back the posts hidden along with post `id` (see `treat`'s `under`). */
function showContext(id: string) {
  for (const cell of document.querySelectorAll<HTMLElement>(`[data-eleven-under="${id}"]`)) {
    release(cell, cell.dataset.elevenHidden ?? '');
  }
}
let listening = false;

/** Runs shorter than this stay as individual lines: their reasons are worth more than the room. */
const GROUP_MIN = 3;

/** Tweet id of the cell drawing a group's line → the tweets in that group. */
const groups = new Map<string, string[]>();
/** Tweets whose group the reader opened back into individual lines. */
const ungrouped = new Set<string>();
let regrouping = false;

/** Whether a cell shows as a collapsed line (or would, if it weren't folded into a group). */
const collapsed = (cell: HTMLElement) =>
  cell.dataset.elevenCollapsed !== undefined && cell.dataset.elevenOpen === undefined;

function setGroup(cell: HTMLElement, label?: string, grouped = false) {
  if (label === undefined) delete cell.dataset.elevenGroup;
  else if (cell.dataset.elevenGroup !== label) cell.dataset.elevenGroup = label;
  if (!grouped) delete cell.dataset.elevenGrouped;
  else if (cell.dataset.elevenGrouped === undefined) cell.dataset.elevenGrouped = '';
}

function applyRun(run: HTMLElement[]) {
  const ids = run.map((cell) => cell.dataset.elevenFor ?? '');
  if (run.length < GROUP_MIN || ids.some((id) => ungrouped.has(id))) {
    for (const cell of run) setGroup(cell);
    return;
  }
  // The first mounted cell draws the line. The rest sit at its bottom edge with no height, so
  // X mounts and unmounts them together with it.
  groups.set(ids[0] ?? '', ids);
  run.forEach((cell, i) => {
    if (i === 0) setGroup(cell, `${run.length} replies collapsed · show`);
    else setGroup(cell, undefined, true);
  });
}

/** The owner of cells hidden because the post they answer is: no feature's, so none releases it. */
const ANSWERS = 'answers';

/**
 * On a post's page, hides the replies under a collapsed or hidden one that answer it (and the
 * answers to those), for as long as it stays that way: X puts a thread's posts in consecutive
 * cells. The post the page is about and the reader's own replies stay, and so does everything
 * below one of those. A reply from someone the reader follows goes too: without the post it
 * answers it says little, and it is one click away.
 *
 * Sets attributes directly: `treat` and `release` would schedule this pass again.
 */
function hideAnswers(cells: HTMLElement[], onStatus: boolean) {
  const about = location.pathname.match(/\/status\/(\d+)/)?.[1];
  const viewer = viewerHandle();
  /** The treated post the cells below may answer, and the posts hidden under it so far. */
  let root: string | undefined;
  const chain = new Set<string>();
  for (const cell of cells) {
    const mine = cell.dataset.elevenHidden === ANSWERS;
    const treated = collapsed(cell) || cell.dataset.elevenHidden !== undefined;
    if (treated && !mine) {
      chain.clear();
      // A post hidden as context for another (`under`) is not one to answer.
      root = cell.dataset.elevenUnder === undefined ? cell.dataset.elevenFor : undefined;
      if (root) chain.add(root);
      continue;
    }
    const article = onStatus && root ? cell.querySelector(sel.tweet) : null;
    const id = article ? tweetIdOf(article) : undefined;
    const post = id ? getTweet(id) : undefined;
    if (
      root &&
      post?.replyToId &&
      chain.has(post.replyToId) &&
      (mine || cell.dataset.elevenCollapsed === undefined) &&
      post.id !== about &&
      post.handle.toLowerCase() !== viewer &&
      !restored.has(post.id)
    ) {
      chain.add(post.id);
      if (!mine || cell.dataset.elevenUnder !== root) {
        cell.dataset.elevenFor = post.id;
        cell.dataset.elevenUnder = root;
        cell.dataset.elevenHidden = ANSWERS;
      }
      continue;
    }
    root = undefined;
    chain.clear();
    if (mine) {
      delete cell.dataset.elevenFor;
      delete cell.dataset.elevenUnder;
      delete cell.dataset.elevenHidden;
    }
  }
}

function regroup() {
  regrouping = false;
  groups.clear();
  const onStatus = document.documentElement.dataset.elevenRoute === 'status';
  const cells = [...document.querySelectorAll<HTMLElement>(sel.cell)];
  hideAnswers(cells, onStatus);
  let run: HTMLElement[] = [];
  const end = () => {
    if (run.length) applyRun(run);
    run = [];
  };
  for (const cell of cells) {
    if (onStatus && collapsed(cell)) {
      run.push(cell);
      continue;
    }
    setGroup(cell);
    // Hidden cells and the empty cells X puts between replies take no room, so they don't
    // break a run.
    if (cell.dataset.elevenHidden === undefined && cell.querySelector(':scope > * > *')) end();
  }
  end();
}

/** Regroups once the feature that is treating cells has finished its pass, before paint. */
function scheduleRegroup() {
  if (regrouping) return;
  regrouping = true;
  queueMicrotask(regroup);
}

function listen() {
  if (listening) return;
  listening = true;
  // X unmounting the cell that draws a group's line hands the line to the next one.
  new MutationObserver((mutations) => {
    for (const { removedNodes } of mutations) {
      for (const node of removedNodes) {
        if ((node as HTMLElement).dataset?.elevenGroup !== undefined) scheduleRegroup();
      }
    }
  }).observe(document, { childList: true, subtree: true });
  // Capture phase, so expanding a placeholder doesn't also open the post underneath.
  document.addEventListener(
    'click',
    (event) => {
      const cell = (event.target as Element | null)?.closest?.<HTMLElement>(
        '[data-eleven-collapsed]:not([data-eleven-open])',
      );
      if (!cell) return;
      event.preventDefault();
      event.stopPropagation();
      const group =
        cell.dataset.elevenGroup !== undefined && groups.get(cell.dataset.elevenFor ?? '');
      if (group) {
        for (const id of group) ungrouped.add(id);
      } else {
        cell.setAttribute('data-eleven-open', '');
        if (cell.dataset.elevenFor) {
          expanded.add(cell.dataset.elevenFor);
          showContext(cell.dataset.elevenFor);
        }
      }
      scheduleRegroup();
    },
    true,
  );
}

/**
 * Applies a treatment to a cell on behalf of `owner` (a feature id). Returns whether the cell
 * is now collapsed or hidden for `owner`.
 *
 * `under` is for a post that is only there as context for another one (the post a reply answers):
 * the id of that other post. The cell is hidden for as long as that post is collapsed or hidden,
 * comes back when the reader shows it, and isn't logged as filtered in its own right.
 */
export function treat(
  cell: HTMLElement,
  owner: string,
  treatment: Treatment,
  label: string,
  tweetId: string,
  under?: string,
): boolean {
  scheduleRegroup();
  if (treatment === 'show') {
    release(cell, owner);
    return false;
  }
  const current = cell.dataset.elevenCollapsed ?? cell.dataset.elevenHidden;
  if (current && current !== owner) return false; // Another feature got here first.
  listen();
  release(cell, owner);
  if (restored.has(tweetId)) return false;
  if (under !== undefined) {
    if (restored.has(under) || expanded.has(under)) return false;
    cell.dataset.elevenFor = tweetId;
    cell.dataset.elevenUnder = under;
    cell.dataset.elevenHidden = owner;
    return true;
  }
  countFiltered(owner, tweetId);
  log.set(tweetId, { id: tweetId, owner, label: label.replace(/ · show$/, '') });
  cell.dataset.elevenFor = tweetId;
  if (treatment === 'hide') {
    cell.dataset.elevenHidden = owner;
  } else {
    cell.dataset.elevenCollapsed = owner;
    cell.dataset.elevenLabel = label;
    if (expanded.has(tweetId)) cell.setAttribute('data-eleven-open', '');
  }
  return true;
}

/** Removes `owner`'s treatment from a cell. */
export function release(cell: HTMLElement, owner: string) {
  scheduleRegroup();
  if (cell.dataset.elevenCollapsed !== owner && cell.dataset.elevenHidden !== owner) return;
  for (const name of [
    'elevenCollapsed',
    'elevenHidden',
    'elevenLabel',
    'elevenFor',
    'elevenOpen',
    'elevenUnder',
  ]) {
    delete cell.dataset[name];
  }
}

/** Removes every treatment `owner` applied, e.g. when its feature is switched off. */
export function releaseAll(owner: string) {
  for (const [id, entry] of log) if (entry.owner === owner) log.delete(id);
  for (const cell of document.querySelectorAll<HTMLElement>(
    `[data-eleven-collapsed="${owner}"], [data-eleven-hidden="${owner}"]`,
  )) {
    release(cell, owner);
  }
}
