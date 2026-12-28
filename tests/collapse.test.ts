import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  clearAside,
  filtered,
  registerJudge,
  release,
  releaseAll,
  restore,
  setAside,
  skippedInModule,
  treat,
  wouldFold,
} from '../src/core/collapse.ts';
import { h } from '../src/core/dom.ts';
import { addTweets } from '../src/core/tweets.ts';

/**
 * A reply list, one cell per character: 'c' collapsed, 'h' hidden, '.' a reply left alone, and
 * '_' one of the empty cells X puts between replies.
 */
function thread(shape: string): HTMLElement[] {
  const cells = [...shape].map((kind) =>
    h('div', { 'data-testid': 'cellInnerDiv' }, h('div', {}, kind !== '_' && h('article'))),
  );
  document.body.replaceChildren(...cells);
  cells.forEach((cell, i) => {
    const kind = shape[i];
    if (kind === 'c') treat(cell, 'test', 'collapse', `@user${i} · show`, `${base}${i}`);
    if (kind === 'h') treat(cell, 'test', 'hide', '', `${base}${i}`);
  });
  return cells;
}
/** Tweet ids are remembered across tests, so each test gets its own. */
let base = 0;
const settled = () => new Promise<void>((resolve) => queueMicrotask(resolve));
const lines = (cells: HTMLElement[]) =>
  cells.map((c) => c.dataset.elevenGroup ?? (c.dataset.elevenGrouped === '' ? '-' : ''));

describe('grouping runs of collapsed replies', () => {
  beforeEach(() => {
    base += 1000;
    document.documentElement.dataset.elevenRoute = 'status';
  });

  it('draws one line for a run of three or more, and leaves shorter runs alone', async () => {
    const cells = thread('.cccc.cc');
    await settled();
    expect(lines(cells)).toEqual(['', '4 replies collapsed · show', '-', '-', '-', '', '', '']);
  });

  it('counts through hidden and empty cells, and opens at an expanded one', async () => {
    const cells = thread('c_chc');
    await settled();
    expect(lines(cells)).toEqual(['3 replies collapsed · show', '', '-', '', '-']);

    cells[0]?.click(); // The group line: back to individual lines.
    await settled();
    expect(lines(cells)).toEqual(['', '', '', '', '']);
    expect(cells[0]?.hasAttribute('data-eleven-open')).toBe(false);

    cells[2]?.click(); // An individual line: opens that reply.
    expect(cells[2]?.hasAttribute('data-eleven-open')).toBe(true);
  });

  it('regroups when a reply in the run is released', async () => {
    const cells = thread('ccccc');
    await settled();
    release(cells[3] as HTMLElement, 'test');
    await settled();
    expect(lines(cells)).toEqual(['3 replies collapsed · show', '-', '-', '', '']);
  });

  it('moves the line to the next reply when X unmounts the first', async () => {
    const cells = thread('cccc');
    await settled();
    cells[0]?.remove();
    await new Promise((resolve) => setTimeout(resolve)); // The observer, then the regroup.

    expect(lines(cells.slice(1))).toEqual(['3 replies collapsed · show', '-', '-']);
  });

  it('keeps individual lines away from a post page', async () => {
    document.documentElement.dataset.elevenRoute = 'home';
    const cells = thread('cccc');
    await settled();
    expect(lines(cells)).toEqual(['', '', '', '']);
  });
});

describe('the filtered list', () => {
  beforeEach(() => {
    base += 1000;
    releaseAll('test');
  });

  it('lists what was filtered with its reason, and restores a post for good', () => {
    const [first, second] = thread('ch') as [HTMLElement, HTMLElement];
    expect(filtered()).toEqual([
      { id: `${base}0`, owner: 'test', label: '@user0', shown: false },
      { id: `${base}1`, owner: 'test', label: '', shown: false },
    ]);

    restore(`${base}1`);
    expect(second.dataset.elevenHidden).toBeUndefined();
    expect(filtered().map((entry) => entry.shown)).toEqual([false, true]);
    // The feature checking the cell again (X re-mounted it, more data arrived) leaves it alone.
    expect(treat(second, 'test', 'hide', '', `${base}1`)).toBe(false);
    expect(second.dataset.elevenHidden).toBeUndefined();

    first.click(); // Opening a collapsed line in the feed counts as shown too.
    expect(filtered().map((entry) => entry.shown)).toEqual([true, true]);
  });

  it('forgets a feature that was switched off', () => {
    thread('cc');
    releaseAll('test');
    expect(filtered()).toEqual([]);
  });
});

describe('a post hidden as context for another', () => {
  beforeEach(() => {
    base += 1000;
    releaseAll('test');
  });

  const conversation = () => {
    const [parent, reply] = thread('.c') as [HTMLElement, HTMLElement];
    treat(parent, 'test', 'hide', '', `${base}0`, `${base}1`);
    return { parent, reply };
  };

  it('is hidden with the collapsed post, unlisted, and comes back when that post is opened', () => {
    const { parent, reply } = conversation();
    expect(parent.dataset.elevenHidden).toBe('test');
    expect(filtered().map((entry) => entry.id)).toEqual([`${base}1`]);

    reply.click();
    expect(parent.dataset.elevenHidden).toBeUndefined();
    // Checked again, it stays: its reply is open.
    expect(treat(parent, 'test', 'hide', '', `${base}0`, `${base}1`)).toBe(false);
  });

  it('comes back when that post is restored from the list', () => {
    const { parent } = conversation();
    restore(`${base}1`);
    expect(parent.dataset.elevenHidden).toBeUndefined();
  });
});

describe('answers to a collapsed reply', () => {
  beforeEach(() => {
    base += 1000;
    releaseAll('test');
    document.documentElement.dataset.elevenRoute = 'status';
    history.replaceState(null, '', `/author/status/${base}0`);
  });

  /** A thread under the page's post: each reply answers the one before it. */
  const posts = (...handles: string[]) => {
    const meta = handles.map((handle, i) => ({
      id: `${base}${i}`,
      authorId: `id-${handle}`,
      handle,
      blueVerified: false,
      orgVerified: false,
      following: handle === 'friend',
      followedBy: false,
      replyToId: i ? `${base}${i - 1}` : undefined,
      text: '',
    }));
    addTweets(meta);
    const cells = meta.map((post) =>
      h(
        'div',
        { 'data-testid': 'cellInnerDiv' },
        h(
          'div',
          {},
          h(
            'article',
            { 'data-testid': 'tweet' },
            h('a', { href: `/${post.handle}/status/${post.id}` }, h('time')),
          ),
        ),
      ),
    );
    document.body.replaceChildren(...cells);
    return cells as HTMLElement[];
  };
  const collapse = (cell: HTMLElement | undefined, i: number) =>
    treat(cell as HTMLElement, 'test', 'collapse', `@user${i} · show`, `${base}${i}`);
  const hidden = (cells: HTMLElement[]) => cells.map((c) => c.dataset.elevenHidden ?? '');

  it('go with it, unlisted, and come back when it is opened', async () => {
    const cells = posts('author', 'slop', 'answer', 'again');
    collapse(cells[1], 1);
    await settled();
    expect(hidden(cells)).toEqual(['', '', 'answers', 'answers']);
    expect(filtered().map((entry) => entry.id)).toEqual([`${base}1`]);

    cells[1]?.click();
    await settled();
    expect(hidden(cells)).toEqual(['', '', '', '']);
  });

  it('come back when the reply is released', async () => {
    const cells = posts('author', 'slop', 'answer');
    collapse(cells[1], 1);
    await settled();
    release(cells[1] as HTMLElement, 'test');
    await settled();
    expect(hidden(cells)).toEqual(['', '', '']);
  });

  it('go with it when someone you follow wrote one, and stay when you did', async () => {
    const cells = posts('author', 'slop', 'friend', 'me', 'answer');
    document.body.append(h('a', { 'data-testid': 'AppTabBar_Profile_Link', href: '/Me' }));
    collapse(cells[1], 1);
    await settled();
    expect(hidden(cells)).toEqual(['', '', 'answers', '', '']);
  });

  it('stay when the page is about one', async () => {
    const cells = posts('slop', 'author', 'answer');
    history.replaceState(null, '', `/author/status/${base}1`);
    collapse(cells[0], 0);
    await settled();
    expect(hidden(cells)).toEqual(['', '', '']);
  });

  it('stay when they answer something else, and away from a post page', async () => {
    // X hasn't mounted the post the last one answers: nothing says it belongs to the run.
    const cells = posts('author', 'slop', 'answer', 'again');
    const last = cells[3] as HTMLElement;
    document.body.replaceChildren(...cells.slice(0, 2), last);
    collapse(cells[1], 1);
    await settled();
    expect(last.dataset.elevenHidden).toBeUndefined();

    document.documentElement.dataset.elevenRoute = 'home';
    document.body.replaceChildren(...cells);
    collapse(cells[1], 1);
    await settled();
    expect(hidden(cells)).toEqual(['', '', '', '']);
  });
});

describe('filter judges and skipping replies in a module', () => {
  beforeEach(() => {
    base += 1000;
    releaseAll('test');
  });

  it('tracks registered judges and respects shown/restored posts', () => {
    const target = `${base}1`;
    const unregister = registerJudge('test-judge', (id) => id === target);
    expect(wouldFold(target)).toBe(true);
    expect(wouldFold(`${base}2`)).toBe(false);

    restore(target);
    expect(wouldFold(target)).toBe(false);

    unregister();
    expect(wouldFold(`${base}3`)).toBe(false);
  });

  it('skips a filtered reply and its answers, keeps the reader’s own and below, and includes shown posts', () => {
    const meta = new Map(
      [
        { id: 'r1', handle: 'slop', replyToId: 'focal' },
        { id: 'a1', handle: 'friend', replyToId: 'r1' },
        { id: 'a2', handle: 'Me', replyToId: 'a1' },
        { id: 'a3', handle: 'other', replyToId: 'a2' },
      ].map((p) => [p.id, p]),
    );
    const post = (id: string) => meta.get(id);

    // Filtered reply takes friend's answer, stops at the reader's own reply and what is below it.
    expect(
      skippedInModule(['r1', 'a1', 'a2', 'a3'], {
        fold: (id) => id === 'r1',
        shown: () => false,
        post,
        about: 'focal',
        viewer: 'me',
      }),
    ).toEqual(['r1', 'a1']);

    // Without the reader's own reply, the whole chain under a filtered reply goes.
    expect(
      skippedInModule(['r1', 'a1', 'a2', 'a3'], {
        fold: (id) => id === 'r1',
        shown: () => false,
        post,
        about: 'focal',
        viewer: 'someoneelse',
      }),
    ).toEqual(['r1', 'a1', 'a2', 'a3']);

    // When the reader brought r1 back, nothing is skipped.
    expect(
      skippedInModule(['r1', 'a1', 'a2', 'a3'], {
        fold: (id) => id === 'r1' && false,
        shown: (id) => id === 'r1',
        post,
        about: 'focal',
        viewer: 'someoneelse',
      }),
    ).toEqual([]);

    // When the reader restored a1 specifically, a1 and everything answering it stay.
    expect(
      skippedInModule(['r1', 'a1', 'a2', 'a3'], {
        fold: (id) => id === 'r1',
        shown: (id) => id === 'a1',
        post,
        about: 'focal',
        viewer: 'someoneelse',
      }),
    ).toEqual(['r1']);

    // An unfiltered top reply with a filtered answer keeps the top reply and skips the answer + chain.
    expect(
      skippedInModule(['r1', 'a1', 'a2', 'a3'], {
        fold: (id) => id === 'a1',
        shown: () => false,
        post,
        about: 'focal',
        viewer: 'someoneelse',
      }),
    ).toEqual(['a1', 'a2', 'a3']);
  });
});

describe('the label treatment', () => {
  beforeEach(() => {
    base += 1000;
    releaseAll('bots');
    releaseAll('reply-triage');
    releaseAll('test');
    document.documentElement.dataset.elevenRoute = 'status';
    history.replaceState(null, '', `/author/status/${base}0`);
  });

  const makeCells = (...posts: { handle: string; replyTo?: number }[]) => {
    const meta = posts.map(({ handle, replyTo }, i) => ({
      id: `${base}${i}`,
      authorId: `id-${handle}`,
      handle,
      blueVerified: false,
      orgVerified: false,
      following: false,
      followedBy: false,
      replyToId: replyTo === undefined ? undefined : `${base}${replyTo}`,
      text: '',
    }));
    addTweets(meta);
    const cells = meta.map((post) =>
      h(
        'div',
        { 'data-testid': 'cellInnerDiv' },
        h(
          'div',
          {},
          h(
            'article',
            { 'data-testid': 'tweet' },
            h('a', { href: `/${post.handle}/status/${post.id}` }, h('time')),
          ),
        ),
      ),
    );
    document.body.replaceChildren(...cells);
    return cells as HTMLElement[];
  };

  it('marks a post without logging, counting, grouping, or hiding its answers', async () => {
    const sent = vi.fn(async () => {});
    Object.assign(chrome.runtime, { sendMessage: sent });
    // Flush anything pending from earlier tests.
    window.dispatchEvent(new Event('pagehide'));
    sent.mockClear();

    const cells = makeCells(
      { handle: 'author' },
      { handle: 'a', replyTo: 0 },
      { handle: 'b', replyTo: 0 },
      { handle: 'labelled', replyTo: 0 },
      { handle: 'answer', replyTo: 3 },
      { handle: 'c', replyTo: 0 },
      { handle: 'd', replyTo: 0 },
    );
    const [_, a, b, labelled, answer, c, d] = cells as [
      HTMLElement,
      HTMLElement,
      HTMLElement,
      HTMLElement,
      HTMLElement,
      HTMLElement,
      HTMLElement,
    ];
    expect(treat(labelled, 'bots', 'label', 'flagged as spam', `${base}3`)).toBe(true);
    window.dispatchEvent(new Event('pagehide'));
    expect(sent).not.toHaveBeenCalled();

    treat(a, 'test', 'collapse', '@a · unverified · show', `${base}1`);
    treat(b, 'test', 'collapse', '@b · unverified · show', `${base}2`);
    treat(c, 'test', 'collapse', '@c · unverified · show', `${base}5`);
    treat(d, 'test', 'collapse', '@d · unverified · show', `${base}6`);
    await settled();
    window.dispatchEvent(new Event('pagehide'));
    expect(sent).toHaveBeenCalledWith({ type: 'filtered', counts: { test: 4 } });

    expect(labelled.dataset.elevenLabelled).toBe('bots');
    expect(labelled.dataset.elevenLabel).toBe('flagged as spam');
    expect(labelled.dataset.elevenCollapsed).toBeUndefined();
    expect(labelled.dataset.elevenHidden).toBeUndefined();
    // Not in the filtered list.
    expect(filtered().map((entry) => entry.id)).not.toContain(`${base}3`);
    // Breaks a run of collapsed replies instead of joining it.
    expect(lines(cells)).toEqual(['', '', '', '', '', '', '']);
    // Does not hide answers below it.
    expect(answer.dataset.elevenHidden).toBeUndefined();
  });

  it('yields to collapse or hide from another feature, and never replaces one', () => {
    const [el] = makeCells({ handle: 'someone' }) as [HTMLElement];
    const id = `${base}0`;

    // Label first, then another feature collapses: collapse replaces the label.
    expect(treat(el, 'bots', 'label', 'flagged as spam', id)).toBe(true);
    expect(treat(el, 'reply-triage', 'collapse', '@someone · unverified · show', id)).toBe(true);
    expect(el.dataset.elevenLabelled).toBeUndefined();
    expect(el.dataset.elevenCollapsed).toBe('reply-triage');
    expect(el.dataset.elevenLabel).toBe('@someone · unverified · show');

    // A later label never replaces a collapse.
    expect(treat(el, 'bots', 'label', 'flagged as spam', id)).toBe(false);
    expect(el.dataset.elevenLabelled).toBeUndefined();
    expect(el.dataset.elevenCollapsed).toBe('reply-triage');

    // Nor an opened collapse.
    el.click();
    expect(el.dataset.elevenOpen).toBe('');
    expect(treat(el, 'bots', 'label', 'flagged as spam', id)).toBe(false);
    expect(el.dataset.elevenLabelled).toBeUndefined();
    releaseAll('reply-triage');

    // Once opened by the reader, another feature still leaves it unlabelled.
    expect(treat(el, 'bots', 'label', 'flagged as spam', id)).toBe(false);
    expect(el.dataset.elevenLabelled).toBeUndefined();
  });

  it('yields to hide from another feature, and keeps the first feature’s label over a second', () => {
    const [first, second] = makeCells({ handle: 'one' }, { handle: 'two' }) as [
      HTMLElement,
      HTMLElement,
    ];

    // Label then hide from another feature: hide replaces the label.
    expect(treat(first, 'bots', 'label', 'flagged as spam', `${base}0`)).toBe(true);
    expect(treat(first, 'reply-triage', 'hide', '@one · unverified · show', `${base}0`)).toBe(true);
    expect(first.dataset.elevenLabelled).toBeUndefined();
    expect(first.dataset.elevenHidden).toBe('reply-triage');
    // A label never replaces a hide.
    expect(treat(first, 'bots', 'label', 'flagged as spam', `${base}0`)).toBe(false);
    expect(first.dataset.elevenHidden).toBe('reply-triage');

    // First feature to label keeps it against another label; releasing another owner leaves it.
    expect(treat(second, 'bots', 'label', 'flagged as spam', `${base}1`)).toBe(true);
    expect(treat(second, 'reply-triage', 'label', 'unverified', `${base}1`)).toBe(false);
    expect(second.dataset.elevenLabel).toBe('flagged as spam');
    release(second, 'reply-triage');
    expect(second.dataset.elevenLabelled).toBe('bots');
    releaseAll('bots');
    expect(second.dataset.elevenLabelled).toBeUndefined();
    expect(second.dataset.elevenLabel).toBeUndefined();
  });

  it('leaves restored posts alone and strips on restore', () => {
    const [el] = makeCells({ handle: 'someone' }) as [HTMLElement];
    const id = `${base}0`;
    expect(treat(el, 'bots', 'label', 'flagged as spam', id)).toBe(true);
    restore(id);
    expect(el.dataset.elevenLabelled).toBeUndefined();
    expect(treat(el, 'bots', 'label', 'flagged as spam', id)).toBe(false);
  });
});

describe('setting posts aside for a view', () => {
  beforeEach(() => {
    base += 1000;
    releaseAll('bots');
    releaseAll('test');
    document.documentElement.dataset.elevenRoute = 'status';
    history.replaceState(null, '', `/author/status/${base}0`);
  });

  const makeCells = (...posts: { handle: string; replyTo?: number; promoted?: true }[]) => {
    const meta = posts.map(({ handle, replyTo, promoted }, i) => ({
      id: `${base}${i}`,
      authorId: `id-${handle}`,
      handle,
      blueVerified: false,
      orgVerified: false,
      following: false,
      followedBy: false,
      replyToId: replyTo === undefined ? undefined : `${base}${replyTo}`,
      ...(promoted ? { promoted } : {}),
      text: '',
    }));
    addTweets(meta);
    const cells = meta.map((post) =>
      h(
        'div',
        { 'data-testid': 'cellInnerDiv' },
        h(
          'div',
          {},
          h(
            'article',
            { 'data-testid': 'tweet' },
            h('a', { href: `/${post.handle}/status/${post.id}` }, h('time')),
          ),
        ),
      ),
    );
    document.body.replaceChildren(...cells);
    return cells as HTMLElement[];
  };

  it('hides without logging or counting, refuses ads, and leaves filter runs and state untouched', async () => {
    const sent = vi.fn(async () => {});
    Object.assign(chrome.runtime, { sendMessage: sent });
    window.dispatchEvent(new Event('pagehide'));
    sent.mockClear();

    const cells = makeCells(
      { handle: 'author' },
      { handle: 'a', replyTo: 0 },
      { handle: 'b', replyTo: 0 },
      { handle: 'c', replyTo: 0 },
      { handle: 'ad', replyTo: 0, promoted: true },
    );
    const [, a, b, c, ad] = cells as [
      HTMLElement,
      HTMLElement,
      HTMLElement,
      HTMLElement,
      HTMLElement,
    ];
    treat(a, 'bots', 'collapse', '@a · flagged as spam · show', `${base}1`);
    treat(b, 'bots', 'collapse', '@b · flagged as spam · show', `${base}2`);
    treat(c, 'bots', 'collapse', '@c · flagged as spam · show', `${base}3`);
    await settled();
    expect(lines(cells)).toEqual(['', '3 replies collapsed · show', '-', '-', '']);
    window.dispatchEvent(new Event('pagehide'));
    sent.mockClear();

    expect(setAside(a, 'view', `${base}1`)).toBe(true);
    expect(setAside(b, 'view', `${base}2`)).toBe(true);
    expect(setAside(ad, 'view', `${base}4`)).toBe(false);
    await settled();
    window.dispatchEvent(new Event('pagehide'));
    expect(sent).not.toHaveBeenCalled();
    expect(a.dataset.elevenAside).toBe('view');
    expect(a.dataset.elevenCollapsed).toBe('bots');
    expect(ad.dataset.elevenAside).toBeUndefined();
    expect(filtered().map((entry) => entry.owner)).toEqual(['bots', 'bots', 'bots']);
    // Underlying runs are untouched by setting aside.
    expect(lines(cells)).toEqual(['', '3 replies collapsed · show', '-', '-', '']);

    clearAside(a, 'view');
    clearAside(b, 'view');
    await settled();
    expect([a.dataset.elevenAside, b.dataset.elevenAside]).toEqual([undefined, undefined]);
    expect(lines(cells)).toEqual(['', '3 replies collapsed · show', '-', '-', '']);
  });
});
