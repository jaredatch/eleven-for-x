// The rules that give a folded post its height the moment X's new client adds it (core/early.ts),
// as folding keeps them.
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { release, releaseAll, restore, type Treatment, treat } from '../src/core/collapse.ts';
import { h } from '../src/core/dom.ts';
import { setEarlyMarker } from '../src/core/early.ts';
import { addTweets } from '../src/core/tweets.ts';
import { setXPage, xPage } from '../src/x/page.ts';
import { post, rowAt, timeline } from './helpers/x-new.ts';

let base = 7_000_000;
const id = (i: number) => `${base + i}`;
const settled = () => new Promise((resolve) => setTimeout(resolve));

const element = () => document.querySelector<HTMLStyleElement>('#eleven-early');
const rules = () => [...(element()?.sheet?.cssRules ?? [])] as CSSStyleRule[];
/** What a post would be the moment X adds it: its early shape, or 'full'. */
const early = (...posts: number[]) =>
  posts.map((i) => {
    const el = post(id(i), { handle: `user${i}` });
    const home = h('div', {}, el);
    document.body.append(home);
    const rule = rules().find((r) => el.matches(r.selectorText));
    home.remove();
    if (!rule) return 'full';
    const padTop = rule.style.paddingTop.replace(/\s+/g, '');
    const height = rule.style.height.replace(/\s+/g, '');
    if (rule.style.display === 'none') return 'gone';
    if (height === 'var(--eleven-line-height)') return 'line';
    if (height === 'calc(var(--eleven-line-height)+var(--eleven-marker-height))') {
      return 'line+marker';
    }
    if (padTop === 'calc(var(--spacing-vertical,12px)+var(--eleven-tag-height))') return 'label';
    if (padTop === 'calc(var(--spacing-vertical,12px)+var(--eleven-marker-height))') {
      return 'marker';
    }
    if (
      padTop ===
      'calc(var(--spacing-vertical,12px)+var(--eleven-marker-height)+var(--eleven-tag-height))'
    ) {
      return 'label+marker';
    }
    return 'unexpected';
  });

let list: HTMLElement;
const mount = (i: number, treatment?: Treatment, handle = `user${i}`) => {
  const el = post(id(i), { handle });
  list.append(rowAt(i, el));
  if (treatment) treat(el, 'test', treatment, `@user${i} · show`, id(i));
  return el;
};
const lines = (...posts: number[]) => posts.map((i) => mount(i, 'collapse'));

beforeEach(async () => {
  base += 1000;
  setXPage('new');
  document.documentElement.classList.add('eleven');
  document.documentElement.dataset.elevenRoute = 'status';
  history.replaceState(null, '', `/author/status/${id(999)}`);
  list = timeline();
  document.body.append(list);
});

afterEach(async () => {
  setEarlyMarker(undefined);
  releaseAll('test');
  await settled();
  document.body.replaceChildren();
  document.documentElement.classList.remove('eleven');
  setXPage('old');
});

describe('the rules for folded posts X has yet to add', () => {
  it('tell a line from what is out of sight, on the page or scrolled away', async () => {
    addTweets([6, 7].map((i) => tweet(i, i === 7 ? 6 : undefined)));
    lines(0, 1, 2);
    mount(3);
    lines(4);
    mount(5, 'hide');
    mount(6, 'collapse');
    mount(7); // Answers the one above.
    await settled();
    const shapes = ['line', 'gone', 'gone', 'full', 'line', 'gone', 'line', 'gone'];
    expect(early(0, 1, 2, 3, 4, 5, 6, 7)).toEqual(shapes);
    list.replaceChildren();
    await settled();
    expect(early(0, 1, 2, 3, 4, 5, 6, 7)).toEqual(shapes);
  });

  it('are for the whole address, so for no other post, and not for one Eleven has met', async () => {
    const el = mount(1, 'collapse');
    await settled();
    const [rule] = rules();
    const matches = (other: Element) => {
      document.body.append(other);
      return other.matches(rule?.selectorText ?? '');
    };
    expect(matches(post(id(1), { handle: 'user1' }))).toBe(true);
    expect(matches(post(`9${id(1)}`, { handle: 'user1' }))).toBe(false);
    expect(matches(post(`${id(1)}9`, { handle: 'user1' }))).toBe(false);
    expect(el.dataset.elevenMet).toBe('');
    expect(el.matches(rule?.selectorText ?? '')).toBe(false);
  });

  it('leave out an address that isn’t written like a post’s', async () => {
    mount(1, 'collapse', 'a"],body,[x="');
    await settled();
    expect(rules()).toEqual([]);
  });

  it('let go of a post the reader opened or restored, and of a group they opened', async () => {
    const [a] = lines(0, 1, 2);
    mount(3);
    const alone = mount(4, 'collapse');
    mount(5, 'hide');
    await settled();
    a?.click();
    alone.click();
    restore(id(5));
    await settled();
    expect(early(0, 1, 2, 4, 5)).toEqual(['line', 'line', 'line', 'full', 'full']);
  });

  it('let go of a released post, and of a feature’s all, scrolled away or not', async () => {
    const [a] = lines(0, 1);
    await settled();
    release(a as HTMLElement, 'test');
    await settled();
    expect(early(0, 1)).toEqual(['full', 'line']);
    list.replaceChildren();
    await settled();
    releaseAll('test');
    await settled();
    expect(early(1)).toEqual(['full']);
    expect(element()).toBeNull();
  });

  it('are gone on another page, and there for Home’s own, without runs', async () => {
    lines(0, 1, 2);
    await settled();
    list.replaceChildren();
    document.documentElement.dataset.elevenRoute = 'home';
    history.replaceState(null, '', '/home');
    lines(10, 11, 12);
    mount(13, 'hide');
    await settled();
    list.replaceChildren();
    await settled();
    expect(early(0, 1, 2)).toEqual(['full', 'full', 'full']);
    expect(early(10, 11, 12, 13)).toEqual(['line', 'line', 'line', 'gone']);

    // New posts above move every row on Home, which says nothing about what is folded.
    const el = post(id(10), { handle: 'user10' });
    list.append(rowAt(30, el));
    treat(el, 'test', 'collapse', '', id(10));
    await settled();
    expect(early(10, 11, 13)).toEqual(['line', 'line', 'gone']);
  });

  it('never keep a post out of sight that is shown elsewhere on the page', async () => {
    const reposted = mount(1, 'hide');
    const original = post(id(1), { handle: 'user1' });
    list.append(rowAt(2, original));
    await settled();
    expect(reposted.dataset.elevenHidden).toBe('test');
    expect(rules().some((rule) => original.matches(rule.selectorText))).toBe(false);
  });

  it('are left alone by a pass that changes nothing, and touched one by one otherwise', async () => {
    const posts = lines(0, 2, 4).map((el, i) => ({ el, i: i * 2 }));
    mount(1);
    await settled();
    const css = element()?.sheet as CSSStyleSheet;
    const before = rules();
    const insert = vi.spyOn(css, 'insertRule');
    const remove = vi.spyOn(css, 'deleteRule');
    const again = async () => {
      for (const { el, i } of posts) {
        release(el, 'test');
        treat(el, 'test', 'collapse', `@user${i} · show`, id(i));
      }
      await settled();
    };
    await again();
    expect(insert).not.toHaveBeenCalled();
    expect(remove).not.toHaveBeenCalled();
    expect(rules()).toEqual(before);

    mount(6, 'hide');
    await again();
    expect(insert).toHaveBeenCalledTimes(1);
    expect(remove).not.toHaveBeenCalled();
  });

  it('come back when X’s code throws the element out', async () => {
    const [a] = lines(0);
    await settled();
    element()?.remove();
    release(a as HTMLElement, 'test');
    treat(a as HTMLElement, 'test', 'collapse', '', id(0));
    await settled();
    expect(early(0)).toEqual(['line']);
    expect(document.querySelectorAll('#eleven-early')).toHaveLength(1);
  });

  it('are nothing to X’s old client', async () => {
    setXPage('old');
    const cell = h('div', { 'data-testid': 'cellInnerDiv' }, h('div', {}, h('article')));
    document.body.append(cell);
    treat(cell, 'test', 'collapse', '', id(0));
    await settled();
    expect(cell.dataset.elevenCollapsed).toBe('test');
    expect(xPage().client).toBe('old');
    expect(element()).toBeNull();
  });

  it('reserve a labelled post’s strip height on remount, and drop or switch it when changed', async () => {
    const a = mount(0, 'label');
    const b = mount(1, 'label');
    await settled();
    expect(early(0, 1)).toEqual(['label', 'label']);

    // Still remembered after scrolling away.
    list.replaceChildren();
    await settled();
    expect(early(0, 1)).toEqual(['label', 'label']);

    // Replaced by a collapse from another feature: switches to 'line'.
    const aAgain = mount(0, 'label');
    treat(aAgain, 'other', 'collapse', '@user0 · unverified · show', id(0));
    await settled();
    expect(early(0, 1)).toEqual(['line', 'label']);
    releaseAll('other');

    // Released or restored: rule is dropped.
    releaseAll('test');
    await settled();
    expect(early(0, 1)).toEqual(['full', 'full']);
    expect(element()).toBeNull();
    expect(a).toBeDefined();
    expect(b).toBeDefined();
  });

  it('composes Catch-up’s divider with plain, labelled and collapsed posts, and keeps hidden posts gone', async () => {
    const plain = mount(0);
    const labelled = mount(1, 'label');
    const collapsed = mount(2, 'collapse');
    const hidden = mount(3, 'hide');
    await settled();

    // Plain + marker.
    setEarlyMarker(plain.dataset.href);
    expect(early(0, 1, 2, 3)).toEqual(['marker', 'label', 'line', 'gone']);

    // Labelled + marker.
    setEarlyMarker(labelled.dataset.href);
    expect(early(0, 1, 2, 3)).toEqual(['full', 'label+marker', 'line', 'gone']);

    // Collapsed + marker; opening the collapsed post drops the fold and keeps the marker.
    setEarlyMarker(collapsed.dataset.href);
    expect(early(0, 1, 2, 3)).toEqual(['full', 'label', 'line+marker', 'gone']);
    collapsed.click();
    await settled();
    expect(early(0, 1, 2, 3)).toEqual(['full', 'label', 'marker', 'gone']);

    // Hidden posts never carry the divider on the new client: stay 'gone', and once restored
    // become 'marker' if still marked.
    setEarlyMarker(hidden.dataset.href);
    expect(early(0, 1, 2, 3)).toEqual(['full', 'label', 'full', 'gone']);
    restore(id(3));
    await settled();
    expect(early(0, 1, 2, 3)).toEqual(['full', 'label', 'full', 'marker']);

    // Clearing both removes the stylesheet cleanly.
    releaseAll('test');
    await settled();
    expect(early(3)).toEqual(['marker']);
    setEarlyMarker(undefined);
    expect(early(3)).toEqual(['full']);
    expect(element()).toBeNull();
  });
});

it('gives a line the height its own padding, text and border add up to', () => {
  const css = readFileSync('src/core/core.css', 'utf8');
  const px = (pattern: RegExp) => Number(css.match(pattern)?.[1]);
  const line = css.slice(css.indexOf('content: attr(data-eleven-label)'));
  const drawn = (pattern: RegExp) => Number(line.match(pattern)?.[1]);
  expect(px(/--eleven-line-height: (\d+)px/)).toBe(
    2 * drawn(/padding-block: (\d+)px/) +
      drawn(/14px \/ (\d+)px/) +
      drawn(/border-bottom: (\d+)px/),
  );
  const tag = css.slice(css.indexOf('html.eleven [data-eleven-labelled]'));
  const drawnTag = (pattern: RegExp) => Number(tag.match(pattern)?.[1]);
  // A label adds its line of text and nothing else: the 8px above the text is tucked under the
  // post's own top padding, which leaves X's 4px between the line and the name.
  expect(px(/--eleven-tag-height: (\d+)px/)).toBe(drawnTag(/13px \/ (\d+)px/));
  expect(tag).toMatch(/height: calc\(var\(--eleven-tag-height\) \+ 8px\);\s+margin-bottom: -8px;/);
  const catchUpCss = readFileSync('src/features/catch-up/style.css', 'utf8');
  const drawnMarker = (pattern: RegExp) => Number(catchUpCss.match(pattern)?.[1]);
  expect(px(/--eleven-marker-height: (\d+)px/)).toBe(
    2 * drawnMarker(/padding: (\d+)px/) +
      drawnMarker(/14px \/ (\d+)px/) +
      drawnMarker(/border-top: (\d+)px/),
  );
});

function tweet(i: number, replyTo?: number) {
  return {
    id: id(i),
    authorId: `author-${i}`,
    handle: `user${i}`,
    blueVerified: false,
    orgVerified: false,
    following: false,
    followedBy: false,
    text: '',
    replyToId: replyTo === undefined ? undefined : id(replyTo),
  };
}
