import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { h, watch } from '../src/core/dom.ts';
import { setXPage, xPage } from '../src/x/page.ts';
import {
  focusedPost,
  iconEl,
  leftMenu,
  post,
  quote,
  row,
  showMore,
  timeline,
} from './helpers/x-new.ts';

const settled = () => new Promise((resolve) => setTimeout(resolve));

afterEach(() => {
  setXPage('old');
  document.body.replaceChildren();
});

describe('the old client', () => {
  const tweet = (id: string, attrs = {}, ...extra: HTMLElement[]) =>
    h(
      'article',
      { 'data-testid': 'tweet', tabindex: '0', ...attrs },
      ...extra,
      h('a', { href: `/someone/status/${id}` }, h('time')),
    );
  const cell = (...content: HTMLElement[]) =>
    h('div', { 'data-testid': 'cellInnerDiv' }, h('div', {}, ...content));

  it('is what a page is until someone says otherwise', () => {
    expect(xPage().client).toBe('old');
  });

  it('answers in cells', () => {
    const cells = [
      cell(tweet('11')),
      cell(),
      cell(h('h2', {}, 'A header')),
      cell(tweet('12', { tabindex: '-1' })),
    ];
    document.body.append(...cells);
    const page = xPage();
    expect([...document.querySelectorAll(page.post)]).toEqual(cells);
    expect(page.timelines()).toEqual([
      [
        { el: cells[0], kind: 'post' },
        { el: cells[1], kind: 'gap' },
        { el: cells[2], kind: 'other' },
        { el: cells[3], kind: 'post' },
      ],
    ]);
    expect(cells.map((el) => page.idOf(el))).toEqual(['11', undefined, undefined, '12']);
    expect(page.focused()).toBe(cells[3]);
    expect(page.row(document.querySelector('time') as Element)).toBe(cells[0]);
  });

  it('knows the reposter and the reader', () => {
    const line = (attrs: Record<string, string>) =>
      h(attrs.href ? 'a' : 'div', attrs, h('span', { 'data-testid': 'socialContext' }, 'Words'));
    const reposted = cell(tweet('11', {}, line({ href: '/Reposter' })));
    const pinned = cell(tweet('12', {}, line({})));
    const plain = cell(tweet('13'));
    document.body.append(
      h('a', { 'data-testid': 'AppTabBar_Profile_Link', href: '/Me' }),
      reposted,
      pinned,
      plain,
    );
    const page = xPage();
    expect([reposted, pinned, plain].map((el) => page.reposter(el))).toEqual([
      'Reposter',
      undefined,
      undefined,
    ]);
    expect([reposted, pinned, plain].map((el) => !!page.socialLine(el))).toEqual([
      true,
      true,
      false,
    ]);
    expect(page.viewer()).toBe('me');
  });
});

describe('the new client', () => {
  beforeEach(() => {
    setXPage('new');
    history.replaceState(null, '', '/author/status/100');
  });

  it('finds the posts, not what they quote or what the focused post quotes', () => {
    const [a, b, c] = [post('1', { quoting: quote('900') }), post('2'), post('3')];
    const focused = focusedPost(quote('901'));
    // A quote drawn like a post, should X do that, is still inside one.
    focused.querySelector('article')?.append(post('902'));
    document.body.append(timeline(row(a, b), row(focused), row(c)));
    expect([...document.querySelectorAll(xPage().post)]).toEqual([a, b, c]);
  });

  it('takes a post’s id from its address, and the focused post’s from the page’s', () => {
    const a = post('1', { quoting: quote('900') });
    const focused = focusedPost(quote('901'));
    document.body.append(timeline(row(focused), row(a)));
    const page = xPage();
    expect(page.idOf(a)).toBe('1');
    expect(page.focused()).toBe(focused);
    expect(document.querySelector(page.focusedPost)).toBe(focused);
    expect(page.idOf(focused)).toBe('100');
    expect(page.idOf(page.row(a) as Element)).toBeUndefined();
  });

  it('doesn’t take a reply for the focused post, whatever its tabindex', () => {
    const reply = post('1');
    reply.setAttribute('tabindex', '-1');
    document.body.append(timeline(row(reply)));
    expect(xPage().focused()).toBeNull();
    expect(document.querySelector(xPage().post)).toBe(reply);
  });

  it('lists each timeline in reading order, with what lies between the posts', () => {
    const [a, b, c, d] = [post('1'), post('2'), post('3'), post('4')];
    const focused = focusedPost(quote('901'));
    const more = showMore();
    const blank = row();
    const between = row(showMore());
    document.body.append(
      timeline(row(focused), row(a, b, more), blank, between, row(c)),
      timeline(row(d)),
    );
    const parts = xPage().timelines();
    expect(parts.map((list) => list.map(({ kind }) => kind))).toEqual([
      ['other', 'post', 'post', 'other', 'other', 'post'],
      ['post'],
    ]);
    expect(parts[0]?.filter(({ kind }) => kind === 'post').map(({ el }) => el)).toEqual([a, b, c]);
    expect(parts[0]?.[0]?.el.contains(focused)).toBe(true);
    expect(parts[0]?.[3]?.el).toBe(more);
    expect(parts[0]?.[4]?.el).toBe(between);
    expect(xPage().row(b)).toBe(xPage().row(a));
  });

  it('tells an ad by its element, not by the id every post names', () => {
    expect(xPage().isAd(post('1'))).toBe(false);
    expect(xPage().isAd(post('2', { ad: true }))).toBe(true);
  });

  it('reads the repost line', () => {
    const page = xPage();
    const reposted = post('1', { repostedBy: 'Reposter' });
    expect(page.reposter(reposted)).toBe('Reposter');
    expect(page.socialLine(reposted)?.textContent).toBe('A name reposted');

    expect(page.socialLine(post('2'))).toBeNull();

    // Another kind of line, and a line that belongs to the quoted post.
    const pinned = post('3', { repostedBy: 'Reposter' });
    pinned.querySelector('svg')?.replaceWith(iconEl('icon-pin-fill'));
    expect(page.socialLine(pinned)).not.toBeNull();
    expect(page.reposter(pinned)).toBeUndefined();
    const inner = quote('900');
    inner.append(h('div', { id: 'x-social' }, iconEl('icon-repost-fill') as HTMLElement));
    expect(page.socialLine(post('4', { quoting: inner }))).toBeNull();
  });

  it.each([false, true])('knows the reader from the person icon (shared: %s)', (shared) => {
    expect(xPage().viewer()).toBeUndefined();
    document.body.append(leftMenu('Me', shared));
    expect(xPage().viewer()).toBe('me');
  });

  it('gives watch() a selector that meets every post once, and again when X mounts it anew', async () => {
    const seen: string[] = [];
    const controller = new AbortController();
    watch(xPage().post, (el) => seen.push(xPage().idOf(el) ?? ''), controller.signal);
    const list = timeline();
    document.body.append(list);
    const first = row(post('1', { quoting: quote('900') }), post('2'));
    list.append(first, row(focusedPost(quote('901'))));
    await settled();
    expect(seen).toEqual(['1', '2']);

    first.remove();
    list.prepend(row(post('1'), post('2')));
    await settled();
    controller.abort();
    expect(seen).toEqual(['1', '2', '1', '2']);
  });
});
