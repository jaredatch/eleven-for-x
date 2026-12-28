// A model of the new client's list: it mounts rows by index (the visible ones and a few around
// them), measures each as it adds it and again after Eleven had its turn, and moves the page along
// when a row above the reader changes height. Nothing Eleven does may make that happen, and a row
// that comes back must have its height from the start.
import { afterEach, describe, expect, it } from 'vitest';
import { releaseAll, type Treatment, treat } from '../src/core/collapse.ts';
import { watch } from '../src/core/dom.ts';
import { addTweets, type TweetMeta } from '../src/core/tweets.ts';
import { setXPage, xPage } from '../src/x/page.ts';
import { focusedPost, post, rowAt, timeline } from './helpers/x-new.ts';

const ROWS = 60;
const VIEWPORT = 900;
/** What X takes a row for until it has measured it. */
const GUESS = 300;
const STEP = 7;

/** Past every microtask, without the wait of a timer: there are thousands of these. */
const settled = () => new Promise((resolve) => setImmediate(resolve));

afterEach(() => {
  releaseAll('test');
  setXPage('old');
  document.documentElement.classList.remove('eleven');
  document.body.replaceChildren();
});

const isLabelEarlyRule = (rule: CSSStyleRule) =>
  rule.style.paddingTop.replace(/\s+/g, '') ===
  'calc(var(--spacing-vertical,12px)+var(--eleven-tag-height))';

function height(li: HTMLElement): number {
  const el = li.querySelector<HTMLElement>('[role="article"]');
  if (!el) return 600;
  const { elevenHidden, elevenGrouped, elevenCollapsed, elevenOpen, elevenLabelled } = el.dataset;
  if (elevenHidden !== undefined || elevenGrouped !== undefined) return 1;
  // Before Eleven had its turn, there are only the rules it left for posts it knows.
  const css = document.querySelector<HTMLStyleElement>('#eleven-early')?.sheet?.cssRules ?? [];
  for (const rule of [...css] as CSSStyleRule[]) {
    if (!el.matches(rule.selectorText)) continue;
    if (rule.style.display === 'none') return 1;
    if (rule.style.height === 'var(--eleven-line-height)') return 41;
    if (isLabelEarlyRule(rule)) return 328;
  }
  if (elevenCollapsed !== undefined && elevenOpen === undefined) return 41;
  return elevenLabelled !== undefined ? 328 : 300;
}

let base = 2_000_000;

interface Scene {
  overscan: number;
  treatment: (i: number) => Treatment;
  answers?: (i: number) => boolean;
  /** Start at this row, as after going back to a page, and scroll up first. */
  from?: number;
  route?: 'status' | 'home';
}

/** Scrolls all the way and back; returns the rows that changed height above the reader. */
async function scrolled({ overscan, treatment, answers, from, route = 'status' }: Scene) {
  base += 1000;
  setXPage('new');
  document.documentElement.classList.add('eleven');
  document.documentElement.dataset.elevenRoute = route;
  history.replaceState(null, '', route === 'status' ? `/author/status/${base + 999}` : '/home');
  addTweets(
    Array.from({ length: ROWS }, (_, i): TweetMeta => {
      const replyToId = answers?.(i) ? `${base + i - 1}` : undefined;
      return {
        id: `${base + i}`,
        authorId: `author-${i}`,
        handle: `user${i}`,
        blueVerified: false,
        orgVerified: false,
        following: false,
        followedBy: false,
        text: '',
        replyToId,
      };
    }),
  );
  const controller = new AbortController();
  watch(
    xPage().post,
    (el) => {
      const i = Number(xPage().idOf(el)) - base;
      treat(el, 'test', treatment(i), `@user${i} · show`, `${base + i}`);
    },
    controller.signal,
  );

  const list = timeline();
  document.body.append(list);
  const heights = new Map<number, number>();
  const heightOf = (i: number) => heights.get(i) ?? GUESS;
  const top = (i: number) => {
    let y = 0;
    for (let k = 0; k < i; k++) y += heightOf(k);
    return y;
  };
  const rows = new Map<number, HTMLElement>();
  const changed: string[] = [];
  const firstMount: string[] = [];
  let scroll = from === undefined ? 0 : top(from);

  const settle = async () => {
    for (let round = 0; round < 200; round++) {
      let first = 0;
      while (first < ROWS - 1 && top(first + 1) <= scroll) first++;
      let last = first;
      while (last < ROWS - 1 && top(last + 1) < scroll + VIEWPORT) last++;
      first = Math.max(0, first - overscan);
      last = Math.min(ROWS - 1, last + overscan);
      let moved = false;
      for (const [i, li] of rows) {
        if (i >= first && i <= last) continue;
        li.remove();
        rows.delete(i);
        moved = true;
      }
      const mountedAt = new Map<number, number>();
      for (let i = first; i <= last; i++) {
        if (rows.has(i)) continue;
        const li = rowAt(i, i ? post(`${base + i}`, { handle: `user${i}` }) : focusedPost());
        const next = [...rows.keys()].filter((k) => k > i).sort((a, b) => a - b)[0];
        list.insertBefore(li, next === undefined ? null : (rows.get(next) ?? null));
        rows.set(i, li);
        moved = true;
        const initial = height(li);
        if (heights.has(i)) {
          if (initial !== heightOf(i)) {
            changed.push(`${i}: back at ${initial}, was ${heightOf(i)}`);
          }
        } else {
          mountedAt.set(i, initial);
        }
      }
      if (!moved) return; // Same rows as before: nobody has anything to do.
      await settled();
      let again = false;
      for (const [i, li] of [...rows].sort(([a], [b]) => a - b)) {
        const now = height(li);
        const was = heightOf(i);
        const initial = mountedAt.get(i);
        if (!heights.has(i) && initial !== undefined && now !== initial && top(i) < scroll) {
          firstMount.push(`${i}: ${initial} → ${now}`);
        }
        if (now === was) continue;
        if (top(i) < scroll) {
          if (heights.has(i)) changed.push(`${i}: ${was} → ${now}`);
          scroll += now - was;
        }
        heights.set(i, now);
        again = true;
      }
      if (!again) return;
    }
    throw new Error('never settled');
  };
  const down = async () => {
    for (; scroll + VIEWPORT < top(ROWS) && top(45) > scroll; scroll += STEP) await settle();
  };
  const up = async () => {
    for (; scroll > 0; scroll = Math.max(0, scroll - STEP)) await settle();
    await settle();
  };

  await settle();
  if (from !== undefined) await up();
  await down();
  await up();
  controller.abort();
  const line = list.querySelector<HTMLElement>('[data-eleven-group]')?.dataset.elevenGroup;
  return { changed, firstMount, line };
}

describe('no row changes height above the reader', () => {
  it.each([1, 5])('a run of 20, with %i more rows mounted either side', async (overscan) => {
    const { changed, line } = await scrolled({
      overscan,
      treatment: (i) => (i >= 1 && i <= 20 ? 'collapse' : 'show'),
    });
    expect(changed).toEqual([]);
    expect(line).toBe('20 replies collapsed · show');
  });

  it.each([1, 5])('the same met from below (%i)', async (overscan) => {
    const { changed, line } = await scrolled({
      overscan,
      from: 30,
      treatment: (i) => (i >= 1 && i <= 20 ? 'collapse' : 'show'),
    });
    expect(changed).toEqual([]);
    expect(line).toBe('20 replies collapsed · show');
  });

  it('short runs, long ones and posts left alone', async () => {
    const { changed } = await scrolled({
      overscan: 1,
      treatment: (i) => (i % 7 > 4 || i % 11 > 6 ? 'collapse' : i % 13 === 3 ? 'hide' : 'show'),
    });
    expect(changed).toEqual([]);
  });

  it('collapsed and hidden posts on Home, where nothing is grouped', async () => {
    const { changed, line } = await scrolled({
      overscan: 1,
      route: 'home',
      treatment: (i) => (i % 5 === 1 ? 'hide' : i % 5 > 2 ? 'collapse' : 'show'),
    });
    expect(changed).toEqual([]);
    expect(line).toBeUndefined();
  });

  it.each([1, 5])('answers to folded replies (%i)', async (overscan) => {
    const { changed } = await scrolled({
      overscan,
      treatment: (i) => (i % 6 === 1 ? 'collapse' : 'show'),
      answers: (i) => i % 6 > 1,
    });
    expect(changed).toEqual([]);
  });

  it.each([1, 5])('labelled posts mixed with collapsed and hidden ones (%i)', async (overscan) => {
    const { changed } = await scrolled({
      overscan,
      treatment: (i) =>
        i % 5 === 1 ? 'label' : i % 7 > 4 ? 'collapse' : i % 11 === 3 ? 'hide' : 'show',
    });
    expect(changed).toEqual([]);
  });

  // Known limit (shared with folds): early.ts only knows posts Eleven has met, so a labelled post
  // encountered for the first time above the viewport adds its 28px strip once after X's initial
  // measurement. Every remount after that reserves the strip ahead of time with zero height change.
  it('shifts once on a labelled post’s first encounter above the viewport, then stays stable', async () => {
    const { changed, firstMount } = await scrolled({
      overscan: 1,
      from: 30,
      treatment: (i) => (i > 0 && i % 5 === 1 ? 'label' : 'show'),
    });
    expect(firstMount.length).toBeGreaterThan(0);
    expect(firstMount.every((entry) => entry.endsWith(': 300 → 328'))).toBe(true);
    expect(changed).toEqual([]);
  });
});
