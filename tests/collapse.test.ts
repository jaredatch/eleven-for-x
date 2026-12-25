import { beforeEach, describe, expect, it } from 'vitest';
import {
  filtered,
  registerJudge,
  release,
  releaseAll,
  restore,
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
