import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { filtered, skippedReplies, wouldFold } from '../src/core/collapse.ts';
import { h, watch } from '../src/core/dom.ts';
import type { Feature, FeatureContext, OptionSchema, OptionValue } from '../src/core/feature.ts';
import { updateMenus } from '../src/core/menus.ts';
import { getPeople, updatePeople, withPersonRule } from '../src/core/people.ts';
import type { Route } from '../src/core/route.ts';
import { resolve } from '../src/core/settings.ts';
import { addTweets, type TweetMeta } from '../src/core/tweets.ts';
import { features } from '../src/features/index.ts';
import peopleFeature from '../src/features/people/index.ts';
import { setRepostsOn } from '../src/features/people/menu.ts';
import postMenus from '../src/features/post-menus/index.ts';
import { openMenu } from '../src/ui/menu.ts';
import { pages } from '../src/ui/settings/pages.ts';
import { peopleRules } from '../src/ui/settings/people.ts';
import { setXPage } from '../src/x/page.ts';
import { SHARE_ICON } from '../src/x/selectors.ts';
import { post as newPost, row as newRow, timeline as newTimeline } from './helpers/x-new.ts';

let next = BigInt(Date.now() - 1288834974657) << 22n;
const newId = () => {
  next += 1n << 40n;
  return String(next);
};
const settled = () => new Promise((resolve) => setTimeout(resolve));

const makeTweet = (facts: Partial<TweetMeta> = {}): TweetMeta => {
  const id = facts.id ?? newId();
  return {
    id,
    authorId: `8${id}`,
    handle: `acct${id}`,
    following: true,
    followedBy: true,
    text: 'hello',
    ...facts,
  };
};

const cellFor = (tweet: TweetMeta, extra: { repostedBy?: string; caret?: boolean } = {}) => {
  const article = h(
    'article',
    { 'data-testid': 'tweet' },
    extra.repostedBy &&
      h('a', { href: `/${extra.repostedBy}` }, h('span', { 'data-testid': 'socialContext' }, 'r')),
    h('a', { role: 'link', href: `/${tweet.handle}/status/${tweet.id}` }, h('time')),
    extra.caret &&
      h('button', {
        type: 'button',
        'aria-haspopup': 'menu',
        'aria-expanded': 'false',
        'data-testid': 'caret',
      }),
  );
  return h('div', { 'data-testid': 'cellInnerDiv' }, article);
};

const viewerNav = (handle: string) =>
  h('nav', {}, h('a', { 'data-testid': 'AppTabBar_Profile_Link', href: `/${handle}` }));

const newViewerNav = (handle: string) => {
  const icon = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  icon.setAttribute('data-icon', 'icon-person');
  const link = h('a', { href: `/${handle}` });
  link.append(icon);
  return h('div', { 'data-app-frame-nav': '' }, h('nav', {}, link));
};

const svgPath = (d: string) => {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  path.setAttribute('d', d);
  svg.append(path);
  return svg;
};

const menuItem = (
  label: string,
  opts: { testid?: string; paths?: string[]; link?: string; attrs?: Record<string, string> } = {},
) => {
  const el = opts.link
    ? h('a', { role: 'menuitem', href: opts.link, 'data-testid': opts.testid, ...opts.attrs })
    : h('div', { role: 'menuitem', tabindex: '0', 'data-testid': opts.testid, ...opts.attrs });
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  for (const d of opts.paths ?? ['M0 0']) {
    const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    p.setAttribute('d', d);
    svg.append(p);
  }
  el.append(svg, h('span', {}, label));
  return el;
};

const stops: (() => void)[] = [];

function start<O extends OptionSchema>(
  feature: Feature<O>,
  route: Route,
  options: Record<string, OptionValue> = {},
) {
  const abort = new AbortController();
  const defaults = Object.entries(feature.options ?? {}).map(([key, o]) => [key, o.default]);
  document.documentElement.dataset.elevenRoute = route.name;
  const cleanup = feature.run?.({
    options: { ...Object.fromEntries(defaults), ...options },
    signal: abort.signal,
    watch: (selector, callback) => watch(selector, callback, abort.signal),
    onRoute: (callback) => callback(route),
    onData: () => {},
  } as FeatureContext<O>);
  const stop = () => {
    abort.abort();
    cleanup?.();
  };
  stops.push(stop);
  return stop;
}

const home: Route = { name: 'home', path: '/home' };

beforeEach(async () => {
  setXPage('old');
  setRepostsOn(false);
  await updatePeople(() => ({}));
  updateMenus(() => ({}));
  vi.stubGlobal('matchMedia', () => ({ matches: false }));
  document.body.replaceChildren();
  document.body.style.backgroundColor = 'rgb(255, 255, 255)';
});

afterEach(async () => {
  for (const stop of stops.splice(0)) stop();
  setXPage('old');
  setRepostsOn(false);
  await updatePeople(() => ({}));
  updateMenus(() => ({}));
  vi.unstubAllGlobals();
  document.body.replaceChildren();
  document.body.style.backgroundColor = '';
  delete document.documentElement.dataset.elevenRoute;
});

describe('Rules for one person — posts filtering', () => {
  it('registers right after bots and words, and before reposts and post-menus', () => {
    const ids = features.map((f) => f.id);
    expect(ids.indexOf('words')).toBe(ids.indexOf('bots') + 1);
    expect(ids.indexOf('people')).toBe(ids.indexOf('words') + 1);
    expect(ids.indexOf('people')).toBeLessThan(ids.indexOf('reposts'));
    expect(ids.indexOf('people')).toBeLessThan(ids.indexOf('post-menus'));
  });

  it('collapses or hides posts, replies and quote posts by a quieted person, and skips reposts of others', async () => {
    const quieted = makeTweet({ authorId: '1001', handle: 'QuietOne' });
    const other = makeTweet({ authorId: '2002', handle: 'OtherOne' });
    const reply = makeTweet({ authorId: '1001', handle: 'QuietOne', replyToId: other.id });
    const quote = makeTweet({ authorId: '1001', handle: 'QuietOne', quoteOf: other.id });
    // QuietOne reposted OtherOne's post: author is OtherOne, so the posts rule leaves it alone.
    const repostedOther = makeTweet({ authorId: '2002', handle: 'OtherOne' });
    // OtherOne reposted QuietOne's post: author is QuietOne, so the posts rule folds it.
    const repostedQuieted = makeTweet({ authorId: '1001', handle: 'QuietOne' });
    addTweets([quieted, other, reply, quote, repostedOther, repostedQuieted]);

    updatePeople(() => withPersonRule({}, '1001', 'QuietOne', 'posts', 'collapse'));
    const cells = [
      cellFor(quieted),
      cellFor(other),
      cellFor(reply),
      cellFor(quote),
      cellFor(repostedOther, { repostedBy: 'QuietOne' }),
      cellFor(repostedQuieted, { repostedBy: 'OtherOne' }),
    ];
    document.body.replaceChildren(viewerNav('Reader'), ...cells);
    start(peopleFeature, home);
    await settled();

    expect(cells[0]?.dataset.elevenCollapsed).toBe('people');
    expect(cells[0]?.dataset.elevenLabel).toBe('@QuietOne · quieted · show');
    expect(cells[1]?.dataset.elevenCollapsed).toBeUndefined();
    expect(cells[2]?.dataset.elevenCollapsed).toBe('people');
    expect(cells[3]?.dataset.elevenCollapsed).toBe('people');
    expect(cells[4]?.dataset.elevenCollapsed).toBeUndefined();
    expect(cells[5]?.dataset.elevenCollapsed).toBe('people');

    // Switching to hide updates mounted posts live.
    updatePeople((p) => withPersonRule(p, '1001', 'QuietOne', 'posts', 'hide'));
    await settled();
    expect(cells[0]?.dataset.elevenHidden).toBe('people');

    // Clearing the rule releases them.
    updatePeople((p) => withPersonRule(p, '1001', 'QuietOne', 'posts', undefined));
    await settled();
    expect(cells[0]?.dataset.elevenHidden).toBeUndefined();
    expect(cells[0]?.dataset.elevenCollapsed).toBeUndefined();
  });

  it('exempts their own profile, the focal post, the reader, bookmarks and ads', async () => {
    const quieted = makeTweet({ authorId: '1001', handle: 'QuietOne' });
    const quietedAd = makeTweet({ authorId: '1001', handle: 'QuietOne', promoted: true });
    const reader = makeTweet({ authorId: '3003', handle: 'Reader' });
    addTweets([quieted, quietedAd, reader]);

    updatePeople(() => {
      let p = withPersonRule({}, '1001', 'QuietOne', 'posts', 'collapse');
      p = withPersonRule(p, '3003', 'Reader', 'posts', 'hide');
      return p;
    });

    // Own profile: left alone.
    const onOwnProfile = cellFor(quieted);
    document.body.replaceChildren(viewerNav('Reader'), onOwnProfile);
    let stop = start(peopleFeature, { name: 'profile', path: '/quietone', user: 'quietone' });
    await settled();
    expect(onOwnProfile.dataset.elevenCollapsed).toBeUndefined();
    stop();

    // Someone else's profile: folded.
    const onOtherProfile = cellFor(quieted);
    document.body.replaceChildren(viewerNav('Reader'), onOtherProfile);
    stop = start(peopleFeature, {
      name: 'profile',
      path: '/someone/with_replies',
      user: 'someone',
    });
    await settled();
    expect(onOtherProfile.dataset.elevenCollapsed).toBe('people');
    stop();

    // Focal post on its status page: left alone.
    const focalCell = cellFor(quieted);
    document.body.replaceChildren(viewerNav('Reader'), focalCell);
    stop = start(peopleFeature, {
      name: 'status',
      path: `/QuietOne/status/${quieted.id}`,
      user: 'QuietOne',
      id: quieted.id,
    });
    await settled();
    expect(focalCell.dataset.elevenCollapsed).toBeUndefined();
    stop();

    // Bookmarks: left alone.
    const bookmarked = cellFor(quieted);
    document.body.replaceChildren(viewerNav('Reader'), bookmarked);
    stop = start(peopleFeature, { name: 'bookmarks', path: '/i/bookmarks' });
    await settled();
    expect(bookmarked.dataset.elevenCollapsed).toBeUndefined();
    stop();

    // Home: ad and reader's own post left alone, quieted post folded.
    const [cQuieted, cAd, cReader] = [cellFor(quieted), cellFor(quietedAd), cellFor(reader)];
    document.body.replaceChildren(viewerNav('Reader'), cQuieted, cAd, cReader);
    stop = start(peopleFeature, home);
    await settled();
    expect(cQuieted.dataset.elevenCollapsed).toBe('people');
    expect(cAd.dataset.elevenCollapsed).toBeUndefined();
    expect(cReader.dataset.elevenHidden).toBeUndefined();
    stop();

    // Search: quieted post folded.
    const onSearch = cellFor(quieted);
    document.body.replaceChildren(viewerNav('Reader'), onSearch);
    stop = start(peopleFeature, { name: 'search', path: '/search' });
    await settled();
    expect(onSearch.dataset.elevenCollapsed).toBe('people');
    stop();
  });

  it('waits until the reader’s menu link arrives before quieting anything, on the old client', async () => {
    const reader = makeTweet({ authorId: '3003', handle: 'Reader' });
    const quieted = makeTweet({ authorId: '1001', handle: 'QuietOne' });
    addTweets([reader, quieted]);
    updatePeople(() => {
      let p = withPersonRule({}, '3003', 'Reader', 'posts', 'hide');
      p = withPersonRule(p, '1001', 'QuietOne', 'posts', 'collapse');
      return p;
    });

    const cReader = cellFor(reader);
    const cQuieted = cellFor(quieted);
    document.body.replaceChildren(cReader, cQuieted);
    start(peopleFeature, home);
    await settled();

    // Reader is unknown: neither post folds, nothing logged, judge says false.
    expect(cReader.dataset.elevenHidden).toBeUndefined();
    expect(cQuieted.dataset.elevenCollapsed).toBeUndefined();
    expect(wouldFold(reader.id)).toBe(false);
    expect(wouldFold(quieted.id)).toBe(false);
    expect(filtered().some((e) => e.id === reader.id)).toBe(false);

    // Menu link arrives late: quieted account folds, reader's own post stays untouched.
    document.body.append(viewerNav('Reader'));
    await settled();
    expect(cReader.dataset.elevenHidden).toBeUndefined();
    expect(cQuieted.dataset.elevenCollapsed).toBe('people');
    expect(wouldFold(reader.id)).toBe(false);
    expect(wouldFold(quieted.id)).toBe(true);
    expect(filtered().some((e) => e.id === reader.id)).toBe(false);
  });

  it('waits until the reader’s menu link arrives before quieting anything, on the new client', async () => {
    setXPage('new');
    const reader = makeTweet({ authorId: '3003', handle: 'Reader' });
    const quieted = makeTweet({ authorId: '1001', handle: 'QuietOne' });
    addTweets([reader, quieted]);
    updatePeople(() => {
      let p = withPersonRule({}, '3003', 'Reader', 'posts', 'hide');
      p = withPersonRule(p, '1001', 'QuietOne', 'posts', 'collapse');
      return p;
    });

    const pReader = newPost(reader.id, { handle: reader.handle });
    const pQuieted = newPost(quieted.id, { handle: quieted.handle });
    const tab = h('button', {
      role: 'tab',
      'data-pinned-timeline': 'for-you',
      'aria-selected': 'true',
    });
    document.body.replaceChildren(tab, newTimeline(newRow(pReader), newRow(pQuieted)));
    start(peopleFeature, home);
    await settled();

    expect(pReader.dataset.elevenHidden).toBeUndefined();
    expect(pQuieted.dataset.elevenCollapsed).toBeUndefined();
    expect(wouldFold(reader.id)).toBe(false);
    expect(wouldFold(quieted.id)).toBe(false);

    document.body.append(newViewerNav('Reader'));
    await settled();
    expect(pReader.dataset.elevenHidden).toBeUndefined();
    expect(pQuieted.dataset.elevenCollapsed).toBe('people');
    expect(pQuieted.dataset.elevenLabel).toBe('@QuietOne · quieted · show');
    expect(wouldFold(reader.id)).toBe(false);
    expect(wouldFold(quieted.id)).toBe(true);
  });

  it('names the outer author and exempts a focused quote post with real X markup', async () => {
    const quieted = makeTweet({ authorId: '1001', handle: 'QuietOne' });
    const outer = makeTweet({ authorId: '2002', handle: 'OuterAuthor', quoteOf: quieted.id });
    addTweets([quieted, outer]);
    updatePeople(() => withPersonRule({}, '1001', 'QuietOne', 'posts', 'collapse'));

    // Real old-client focused quote post: the quoted post's <time> sits inside div[role="link"]
    // without an anchor, while the outer post's own timestamp anchor carries role="link".
    const focalArticle = h(
      'article',
      { 'data-testid': 'tweet', tabindex: '-1' },
      h('div', { role: 'link' }, h('time')),
      h('a', { role: 'link', href: `/OuterAuthor/status/${outer.id}` }, h('time')),
      h('button', {
        type: 'button',
        'aria-haspopup': 'menu',
        'aria-expanded': 'true',
        'data-testid': 'caret',
      }),
    );
    const focalCell = h('div', { 'data-testid': 'cellInnerDiv' }, focalArticle);
    const statusRoute: Route = {
      name: 'status',
      path: `/OuterAuthor/status/${outer.id}`,
      user: 'OuterAuthor',
      id: outer.id,
    };
    document.body.replaceChildren(viewerNav('Reader'), focalCell);
    start(peopleFeature, statusRoute);
    await settled();

    // Focused quote post is exempt (not folded even when the quoted author is quieted).
    expect(focalCell.dataset.elevenCollapsed).toBeUndefined();

    // Opening its ⋯ menu names the outer author, not the quoted author.
    const dropdown = h('div', { 'data-testid': 'Dropdown' }, menuItem('Report post'));
    document.body.append(h('div', { role: 'menu' }, h('div', {}, dropdown)));
    await settled();
    expect(dropdown.querySelector('[data-eleven-people="rules"] span')?.textContent).toBe(
      'Rules for @OuterAuthor',
    );
  });

  it('registers a judge for unmounted replies (Markdown) and declares pace only when a posts rule exists', async () => {
    const root = makeTweet({ authorId: '2002', handle: 'Author' });
    const quietReply = makeTweet({ authorId: '1001', handle: 'QuietOne', replyToId: root.id });
    const answerToQuiet = makeTweet({
      authorId: '4004',
      handle: 'Bystander',
      replyToId: quietReply.id,
    });
    const normalReply = makeTweet({ authorId: '5005', handle: 'Normal', replyToId: root.id });
    addTweets([root, quietReply, answerToQuiet, normalReply]);

    expect(peopleFeature.page?.({})?.pace).toEqual([]);
    updatePeople(() => withPersonRule({}, '1001', 'QuietOne', 'reposts', 'hide'));
    expect(peopleFeature.page?.({})?.pace).toEqual([]);
    updatePeople((p) => withPersonRule(p, '1001', 'QuietOne', 'posts', 'collapse'));
    expect(peopleFeature.page?.({})?.pace).toEqual(['timeline', 'replies', 'search']);

    const statusRoute: Route = {
      name: 'status',
      path: `/Author/status/${root.id}`,
      user: 'Author',
      id: root.id,
    };
    document.body.replaceChildren(viewerNav('Reader'));
    const stop = start(peopleFeature, statusRoute);
    await settled();

    expect(wouldFold(quietReply.id)).toBe(true);
    expect(wouldFold(root.id)).toBe(false);
    expect(wouldFold(normalReply.id)).toBe(false);
    expect(skippedReplies([[quietReply.id, answerToQuiet.id], [normalReply.id]], root.id)).toEqual([
      quietReply.id,
      answerToQuiet.id,
    ]);

    stop();
    expect(wouldFold(quietReply.id)).toBe(false);
  });
});

describe('Rules for one person — ⋯ menu row and Eleven menu', () => {
  const openMoreMenu = (
    tweet: TweetMeta,
    rows: HTMLElement[] = [
      menuItem('Add/remove from Lists', { link: '/i/lists/add_member' }),
      menuItem('Mute @someone', { paths: ['M16 22', 'M16 6.5'] }),
      menuItem('Report post', { testid: 'report' }),
    ],
    viaClick = true,
  ) => {
    const cell = cellFor(tweet, { caret: true });
    const caret = cell.querySelector<HTMLButtonElement>('[data-testid="caret"]') as HTMLElement;
    const dropdown = h('div', { 'data-testid': 'Dropdown' }, ...rows);
    const wrapper = h('div', {}, dropdown);
    const menu = h('div', { role: 'menu' }, wrapper);
    document.body.replaceChildren(viewerNav('Reader'), cell);
    if (viaClick) caret.click();
    caret.setAttribute('aria-expanded', 'true');
    document.body.append(menu);
    return { caret, menu, wrapper, dropdown };
  };

  it('adds “Rules for @handle” to a post’s ⋯ menu, closes it with Escape, and opens Eleven’s menu', async () => {
    const author = makeTweet({ authorId: '1001', handle: 'Alice' });
    addTweets([author]);
    setRepostsOn(true);
    start(peopleFeature, home);

    const { menu, wrapper, dropdown } = openMoreMenu(author);
    Object.defineProperty(dropdown, 'offsetHeight', { configurable: true, value: 240 });
    await settled();

    // fitMenu corrects X's opening height transition to include the added row.
    wrapper.style.height = '196px';
    await settled();
    expect(wrapper.style.height).toBe('240px');

    const row = dropdown.querySelector<HTMLElement>('[data-eleven-people="rules"]');
    expect(row).not.toBeNull();
    expect(row?.querySelector('span')?.textContent).toBe('Rules for @Alice');
    expect(row?.hasAttribute('data-testid')).toBe(false);
    expect(row?.hasAttribute('data-eleven-menu-hidden')).toBe(false);
    const path = row?.querySelector('path');
    expect(path?.getAttribute('fill')).toBe('none');
    expect(path?.getAttribute('stroke')).toBe('currentColor');

    const escapes: KeyboardEvent[] = [];
    menu.addEventListener('keyup', (e) => escapes.push(e as KeyboardEvent));

    row?.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: 400, clientY: 220 }));
    expect(escapes.map((e) => e.key)).toEqual(['Escape']);

    const host = document.getElementById('eleven-menu-host');
    const dialog = host?.shadowRoot?.querySelector<HTMLElement>('.menu');
    expect(dialog?.getAttribute('aria-label')).toBe('Rules for @Alice');
    const labels = [...(dialog?.querySelectorAll('.rule-label') ?? [])].map((el) => el.textContent);
    expect(labels).toEqual(['Posts', 'Reposts', 'Quote posts']);

    // Clicking Collapse under Posts saves the rule and keeps the menu open with the pill checked.
    const postsGroup = dialog?.querySelector('[aria-label="Posts from @Alice"]');
    const collapseBtn = [...(postsGroup?.querySelectorAll('button') ?? [])].find(
      (b) => b.textContent === 'Collapse',
    );
    collapseBtn?.click();
    expect(getPeople()['1001']).toEqual({ handle: 'Alice', posts: 'collapse' });
    expect(collapseBtn?.getAttribute('aria-checked')).toBe('true');

    // Setting Quote posts too updates the same person without dropping Posts.
    const quotesGroup = dialog?.querySelector('[aria-label="Quote posts from @Alice"]');
    const hideQuotes = [...(quotesGroup?.querySelectorAll('button') ?? [])].find(
      (b) => b.textContent === 'Hide',
    );
    hideQuotes?.click();
    expect(getPeople()['1001']).toEqual({ handle: 'Alice', posts: 'collapse', quotes: 'hide' });
  });

  it('skips disabled/selected templates and strips stray attributes from the cloned row', async () => {
    const author = makeTweet({ authorId: '1001', handle: 'Alice' });
    addTweets([author]);
    start(peopleFeature, home);

    const disabledRow = menuItem('Disabled', {
      attrs: { 'aria-disabled': 'true', class: 'disabled-cls' },
    });
    const selectedRow = menuItem('Selected', {
      attrs: { 'aria-selected': 'true', class: 'selected-cls' },
    });
    const dirtyPlain = menuItem('Report post', {
      testid: 'report',
      attrs: {
        id: 'x-row-1',
        class: 'x-row-style',
        'aria-disabled': 'false',
        'aria-describedby': 'tip-1',
        'aria-selected': 'false',
        onclick: 'alert(1)',
        'data-eleven-menu-hidden': '',
      },
    });
    dirtyPlain.querySelector('span')?.setAttribute('data-testid', 'inner-label');
    dirtyPlain.querySelector('span')?.setAttribute('id', 'inner-id');

    const { dropdown } = openMoreMenu(author, [disabledRow, selectedRow, dirtyPlain]);
    await settled();

    const row = dropdown.querySelector<HTMLElement>('[data-eleven-people="rules"]');
    expect(row).not.toBeNull();
    expect(row?.className).toBe('x-row-style');
    expect(row?.getAttribute('role')).toBe('menuitem');
    expect(row?.getAttribute('tabindex')).toBe('0');
    for (const attr of [
      'id',
      'data-testid',
      'aria-disabled',
      'aria-describedby',
      'aria-selected',
      'onclick',
      'data-eleven-menu-hidden',
    ]) {
      expect(row?.hasAttribute(attr), attr).toBe(false);
    }
    const span = row?.querySelector('span');
    expect(span?.hasAttribute('data-testid')).toBe(false);
    expect(span?.hasAttribute('id')).toBe(false);
  });

  it('hides Reposts and Quote posts groups in Eleven’s menu when Reposts and quotes is off', async () => {
    const author = makeTweet({ authorId: '1001', handle: 'Alice' });
    addTweets([author]);
    setRepostsOn(false);
    start(peopleFeature, home);

    const { dropdown } = openMoreMenu(author, undefined, false);
    await settled();

    dropdown
      .querySelector<HTMLElement>('[data-eleven-people="rules"]')
      ?.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: 200, clientY: 120 }));
    const dialog = document
      .getElementById('eleven-menu-host')
      ?.shadowRoot?.querySelector<HTMLElement>('.menu');
    const labels = [...(dialog?.querySelectorAll('.rule-label') ?? [])].map((el) => el.textContent);
    expect(labels).toEqual(['Posts']);
  });

  it.each(['Enter', ' '] as const)(
    'opens Eleven’s menu from %s with focus, blocks shortcuts to X, and restores focus on Escape',
    async (key) => {
      const author = makeTweet({ authorId: '1001', handle: 'Alice' });
      addTweets([author]);
      start(peopleFeature, home);

      const { caret, menu, dropdown } = openMoreMenu(author, undefined, false);
      await settled();

      let escaped = false;
      menu.addEventListener('keyup', (e) => {
        if ((e as KeyboardEvent).key === 'Escape') escaped = true;
      });

      const row = dropdown.querySelector<HTMLElement>('[data-eleven-people="rules"]');
      row?.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
      expect(escaped).toBe(true);

      const host = document.getElementById('eleven-menu-host');
      const firstButton = host?.shadowRoot?.querySelector<HTMLButtonElement>('button');
      expect(document.activeElement).toBe(host);
      expect(host?.shadowRoot?.activeElement).toBe(firstButton);

      // Keys pressed inside the menu do not reach X's document-level shortcuts.
      const leaked: string[] = [];
      const onDocKey = (e: KeyboardEvent) => leaked.push(e.key);
      document.addEventListener('keydown', onDocKey);
      firstButton?.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'n', bubbles: true, composed: true }),
      );
      document.removeEventListener('keydown', onDocKey);
      expect(leaked).toEqual([]);

      // Pressing Escape closes the menu and puts focus back on the post's caret button.
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      expect(document.getElementById('eleven-menu-host')).toBeNull();
      expect(document.activeElement).toBe(caret);

      // If the post was hidden while the menu was open, Escape does not focus the hidden caret.
      row?.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
      caret
        .closest<HTMLElement>('[data-testid="cellInnerDiv"]')
        ?.setAttribute('data-eleven-hidden', 'people');
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      expect(document.activeElement).not.toBe(caret);
    },
  );

  it('keeps focus in Eleven’s menu when X hands it back to the caret as its own menu closes', async () => {
    const author = makeTweet({ authorId: '1001', handle: 'Alice' });
    addTweets([author]);
    start(peopleFeature, home);

    const { caret, dropdown } = openMoreMenu(author, undefined, false);
    await settled();
    const row = dropdown.querySelector<HTMLElement>('[data-eleven-people="rules"]');
    const now = vi.spyOn(performance, 'now').mockReturnValue(1000);

    row?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    const host = document.getElementById('eleven-menu-host');
    const firstButton = host?.shadowRoot?.querySelector<HTMLButtonElement>('button');

    // X's menu closes a moment later and focuses the button that opened it.
    now.mockReturnValue(1027);
    caret.focus();
    expect(document.activeElement).toBe(host);
    expect(host?.shadowRoot?.activeElement).toBe(firstButton);

    // Later, focus on the caret is the reader's own doing and stays there.
    now.mockReturnValue(1600);
    caret.focus();
    expect(document.activeElement).toBe(caret);

    // A menu opened with the pointer never takes focus, from the caret or anywhere.
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    now.mockReturnValue(2000);
    row?.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: 200, clientY: 120 }));
    now.mockReturnValue(2027);
    caret.focus();
    expect(document.activeElement).toBe(caret);
    now.mockRestore();
  });

  it('restores focus to the caret on scroll or external rule change, but not on outside click', async () => {
    const author = makeTweet({ authorId: '1001', handle: 'Alice' });
    addTweets([author]);
    start(peopleFeature, home);

    const { caret, dropdown } = openMoreMenu(author, undefined, false);
    await settled();
    const row = dropdown.querySelector<HTMLElement>('[data-eleven-people="rules"]');

    // Closing via scroll restores focus to the caret.
    row?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    expect(document.activeElement).toBe(document.getElementById('eleven-menu-host'));
    window.dispatchEvent(new Event('scroll'));
    expect(document.getElementById('eleven-menu-host')).toBeNull();
    expect(document.activeElement).toBe(caret);

    // Closing via external rule change restores focus to the caret.
    row?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await updatePeople((p) => withPersonRule(p, '1001', 'Alice', 'quotes', 'hide'));
    expect(document.getElementById('eleven-menu-host')).toBeNull();
    expect(document.activeElement).toBe(caret);

    // Clicking outside leaves focus where the reader clicked instead of pulling it back to caret.
    const outside = h('button', { type: 'button' }, 'Outside');
    document.body.append(outside);
    row?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    outside.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
    outside.focus();
    expect(document.getElementById('eleven-menu-host')).toBeNull();
    expect(document.activeElement).toBe(outside);
  });

  it('leaves Escape unconsumed when focus is outside Eleven’s menu (archive or tabbed-out person menu)', async () => {
    const field = h('input', { type: 'text' });
    document.body.append(field);
    field.focus();

    // Pointer-opened archive menu: focus stays in the text field and Escape still reaches it.
    openMenu(
      'View archived',
      { x: 100, y: 100 },
      [h('a', { href: 'https://example.com' }, 'Wayback')],
      true,
    );
    expect(document.activeElement).toBe(field);
    let fieldSawEscape = false;
    let fieldEventDefaultPrevented = true;
    field.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        fieldSawEscape = true;
        fieldEventDefaultPrevented = e.defaultPrevented;
      }
    });
    field.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
    );
    expect(document.getElementById('eleven-menu-host')).toBeNull();
    expect(fieldSawEscape).toBe(true);
    expect(fieldEventDefaultPrevented).toBe(false);

    // Person menu opened via keyboard, then tabbed out to a field: Escape closes menu without
    // consuming the event or pulling focus away from the field.
    const author = makeTweet({ authorId: '1001', handle: 'Alice' });
    addTweets([author]);
    start(peopleFeature, home);
    const { dropdown } = openMoreMenu(author, undefined, false);
    document.body.append(field);
    await settled();
    dropdown
      .querySelector<HTMLElement>('[data-eleven-people="rules"]')
      ?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    field.focus();
    fieldSawEscape = false;
    field.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
    );
    expect(document.getElementById('eleven-menu-host')).toBeNull();
    expect(fieldSawEscape).toBe(true);
    expect(document.activeElement).toBe(field);
  });

  it('closes an open person menu when rules change from outside, while staying open on its own clicks', async () => {
    const author = makeTweet({ authorId: '1001', handle: 'Alice' });
    addTweets([author]);
    start(peopleFeature, home);

    const { dropdown } = openMoreMenu(author);
    await settled();
    dropdown
      .querySelector<HTMLElement>('[data-eleven-people="rules"]')
      ?.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: 300, clientY: 200 }));

    // Own click inside the menu keeps it open.
    const collapseBtn = [
      ...(document
        .getElementById('eleven-menu-host')
        ?.shadowRoot?.querySelectorAll<HTMLButtonElement>('button') ?? []),
    ].find((b) => b.textContent === 'Collapse');
    collapseBtn?.click();
    expect(document.getElementById('eleven-menu-host')).not.toBeNull();

    // External update closes the menu so stale state is never shown.
    await updatePeople((p) => withPersonRule(p, '1001', 'Alice', 'posts', 'hide'));
    expect(document.getElementById('eleven-menu-host')).toBeNull();
  });

  it('credits a dropdown to the actually expanded caret and drops stale or ambiguous presses', async () => {
    const alice = makeTweet({ authorId: '1001', handle: 'Alice' });
    const bob = makeTweet({ authorId: '2002', handle: 'Bob' });
    addTweets([alice, bob]);
    start(peopleFeature, home);

    // Click Alice's caret (expanded), then Bob's caret (not expanded) before Alice's dropdown mounts.
    const aliceCell = cellFor(alice, { caret: true });
    const bobCell = cellFor(bob, { caret: true });
    document.body.replaceChildren(viewerNav('Reader'), aliceCell, bobCell);
    const aliceCaret = aliceCell.querySelector<HTMLElement>('[data-testid="caret"]') as HTMLElement;
    const bobCaret = bobCell.querySelector<HTMLElement>('[data-testid="caret"]') as HTMLElement;
    aliceCaret.click();
    aliceCaret.setAttribute('aria-expanded', 'true');
    bobCaret.click();
    const aliceDrop = h('div', { 'data-testid': 'Dropdown' }, menuItem('Report post'));
    document.body.append(h('div', { role: 'menu' }, h('div', {}, aliceDrop)));
    await settled();
    expect(aliceDrop.querySelector('[data-eleven-people="rules"] span')?.textContent).toBe(
      'Rules for @Alice',
    );

    // A caret click that opens nothing (aria-expanded stays "false") is not credited to a later
    // unrelated dropdown.
    aliceCaret.setAttribute('aria-expanded', 'false');
    bobCaret.click();
    const orphanDrop = h('div', { 'data-testid': 'Dropdown' }, menuItem('Copy link'));
    document.body.append(h('div', { role: 'menu' }, h('div', {}, orphanDrop)));
    await settled();
    expect(orphanDrop.querySelector('[data-eleven-people]')).toBeNull();

    // Ambiguous: two carets both aria-expanded="true", even after clicking Bob within 500ms -> no row.
    aliceCaret.setAttribute('aria-expanded', 'true');
    bobCaret.setAttribute('aria-expanded', 'true');
    aliceCaret.click();
    bobCaret.click();
    const ambigDrop = h('div', { 'data-testid': 'Dropdown' }, menuItem('Report post'));
    document.body.append(h('div', { role: 'menu' }, h('div', {}, ambigDrop)));
    await settled();
    expect(ambigDrop.querySelector('[data-eleven-people]')).toBeNull();

    // Stale press (>500ms old, even without aria-expanded="false") is dropped.
    aliceCaret.removeAttribute('aria-expanded');
    bobCaret.removeAttribute('aria-expanded');
    const nowSpy = vi.spyOn(performance, 'now');
    nowSpy.mockReturnValue(1000);
    aliceCaret.click();
    nowSpy.mockReturnValue(1600);
    const staleDrop = h('div', { 'data-testid': 'Dropdown' }, menuItem('Report post'));
    document.body.append(h('div', { role: 'menu' }, h('div', {}, staleDrop)));
    await settled();
    nowSpy.mockRestore();
    expect(staleDrop.querySelector('[data-eleven-people]')).toBeNull();
  });

  it('does not add the row when viewer is unknown, on own posts, ads, Share menus, or non-post menus', async () => {
    const own = makeTweet({ authorId: '3003', handle: 'Reader' });
    const ad = makeTweet({ authorId: '1001', handle: 'Sponsor', promoted: true });
    const normal = makeTweet({ authorId: '2002', handle: 'Alice' });
    addTweets([own, ad, normal]);
    start(peopleFeature, home);

    // Viewer unknown (no nav link): no row added even on a normal post.
    const noNavCell = cellFor(normal, { caret: true });
    document.body.replaceChildren(noNavCell);
    const noNavCaret = noNavCell.querySelector<HTMLElement>('[data-testid="caret"]') as HTMLElement;
    noNavCaret.setAttribute('aria-expanded', 'true');
    const noNavDrop = h('div', { 'data-testid': 'Dropdown' }, menuItem('Report post'));
    document.body.append(h('div', { role: 'menu' }, h('div', {}, noNavDrop)));
    await settled();
    expect(noNavDrop.querySelector('[data-eleven-people]')).toBeNull();

    // Reader's own post (matched by viewer).
    let opened = openMoreMenu(own);
    await settled();
    expect(opened.dropdown.querySelector('[data-eleven-people]')).toBeNull();

    // Ad.
    opened = openMoreMenu(ad);
    await settled();
    expect(opened.dropdown.querySelector('[data-eleven-people]')).toBeNull();

    // Share menu on a normal post (button has SHARE_ICON, not data-testid="caret").
    const shareBtn = h(
      'button',
      { type: 'button', 'aria-haspopup': 'menu', 'aria-expanded': 'true' },
      svgPath(SHARE_ICON),
    );
    const article = h(
      'article',
      { 'data-testid': 'tweet' },
      h('a', { role: 'link', href: `/Alice/status/${normal.id}` }, h('time')),
      shareBtn,
    );
    document.body.replaceChildren(viewerNav('Reader'), article);
    shareBtn.click();
    const shareDrop = h('div', { 'data-testid': 'Dropdown' }, menuItem('Copy link'));
    document.body.append(h('div', { role: 'menu' }, h('div', {}, shareDrop)));
    await settled();
    expect(shareDrop.querySelector('[data-eleven-people]')).toBeNull();

    // Caret outside any tweet (e.g. a sidebar trend).
    const trendCaret = h('button', {
      type: 'button',
      'aria-haspopup': 'menu',
      'aria-expanded': 'true',
      'data-testid': 'caret',
    });
    document.body.replaceChildren(viewerNav('Reader'), trendCaret);
    trendCaret.click();
    const trendDrop = h('div', { 'data-testid': 'Dropdown' }, menuItem('Not interested'));
    document.body.append(h('div', { role: 'menu' }, h('div', {}, trendDrop)));
    await settled();
    expect(trendDrop.querySelector('[data-eleven-people]')).toBeNull();
  });

  it('lets post-menus hide and reorder the “Rules for @handle” row', async () => {
    const author = makeTweet({ authorId: '1001', handle: 'Alice' });
    addTweets([author]);
    updateMenus(() => ({
      post: { order: ['personRules', 'report'], hidden: ['block'] },
    }));
    start(peopleFeature, home);
    start(postMenus, home);

    const { dropdown } = openMoreMenu(author, [
      menuItem('Block @Alice', { testid: 'block' }),
      menuItem('Report post', { testid: 'report' }),
    ]);
    await settled();

    expect([...dropdown.children].map((el) => el.querySelector('span')?.textContent)).toEqual([
      'Rules for @Alice',
      'Report post',
      'Block @Alice',
    ]);
    expect(
      dropdown.querySelector('[data-testid="block"]')?.hasAttribute('data-eleven-menu-hidden'),
    ).toBe(true);
    expect(
      dropdown
        .querySelector('[data-eleven-people="rules"]')
        ?.hasAttribute('data-eleven-menu-hidden'),
    ).toBe(false);

    // Hiding personRules hides the added row.
    updateMenus(() => ({ post: { hidden: ['personRules'] } }));
    const second = openMoreMenu(author, [menuItem('Report post', { testid: 'report' })]);
    await settled();
    expect(
      second.dropdown
        .querySelector('[data-eleven-people="rules"]')
        ?.hasAttribute('data-eleven-menu-hidden'),
    ).toBe(true);
  });

  it('removes the added row and undoes menu lifting when the feature stops', async () => {
    const author = makeTweet({ authorId: '1001', handle: 'Alice' });
    addTweets([author]);
    const stop = start(peopleFeature, home);

    const { menu, dropdown } = openMoreMenu(author);
    menu.getBoundingClientRect = () => {
      const dy = Number(menu.style.transform.match(/translateY\((-?\d+)px\)/)?.[1] ?? 0);
      return new DOMRect(0, window.innerHeight - 100 + dy, 220, 150);
    };
    Object.defineProperty(dropdown, 'scrollHeight', { configurable: true, value: 150 });
    await settled();

    expect(dropdown.querySelector('[data-eleven-people="rules"]')).not.toBeNull();
    expect(menu.style.transform).toMatch(/^translateY\(-\d+px\)$/);

    stop();
    await settled();
    expect(dropdown.querySelector('[data-eleven-people="rules"]')).toBeNull();
    expect(menu.style.transform).toBe('');

    // Stopping before the queued microtask runs leaves no transform behind either.
    const stop2 = start(peopleFeature, home);
    const second = openMoreMenu(author);
    second.menu.getBoundingClientRect = () => {
      const dy = Number(second.menu.style.transform.match(/translateY\((-?\d+)px\)/)?.[1] ?? 0);
      return new DOMRect(0, window.innerHeight - 100 + dy, 220, 150);
    };
    Object.defineProperty(second.dropdown, 'scrollHeight', { configurable: true, value: 150 });
    await Promise.resolve(); // Let MutationObserver watch run, before queued microtask settles.
    stop2();
    await settled();
    expect(second.menu.style.transform).toBe('');
  });
});

describe('People settings page editor', () => {
  it('uses pills for Posts and select menus for Reposts and Quote posts, updates and clears them, and dims inactive features', () => {
    updatePeople(() => ({
      '10': { handle: 'Alice', posts: 'hide', quotes: 'collapse' },
      '20': { handle: 'Bob', reposts: 'show' },
    }));

    const view = peopleRules({ postsOn: true, repostsOn: false });
    const rows = [...view.querySelectorAll<HTMLElement>('.person')];
    expect(rows).toHaveLength(2);
    expect(rows[0]?.querySelector('.handle')?.textContent).toBe('@Alice');

    // Reposts and Quote posts rows are dimmed while Reposts and quotes is off.
    const aliceRules = [...(rows[0]?.querySelectorAll<HTMLElement>('.person-rule') ?? [])];
    expect(aliceRules.map((el) => el.classList.contains('dim'))).toEqual([false, true, true]);

    // Posts keeps its three segmented pills; Reposts and Quote posts use <select> menus.
    expect(
      view.querySelector('[data-key="person|10|posts|hide"]')?.getAttribute('aria-checked'),
    ).toBe('true');
    const repostsSelect = view.querySelector<HTMLSelectElement>('[data-key="person|10|reposts"]');
    const quotesSelect = view.querySelector<HTMLSelectElement>('[data-key="person|10|quotes"]');
    expect(repostsSelect?.tagName).toBe('SELECT');
    expect(repostsSelect?.value).toBe('default');
    expect(repostsSelect?.className).toBe('select');
    expect(quotesSelect?.tagName).toBe('SELECT');
    expect(quotesSelect?.value).toBe('collapse');
    expect(quotesSelect?.className).toBe('select act');

    // Clearing Posts to Default leaves Quotes intact.
    view.querySelector<HTMLButtonElement>('[data-key="person|10|posts|default"]')?.click();
    expect(getPeople()['10']).toEqual({ handle: 'Alice', quotes: 'collapse' });

    // Changing Reposts via its menu adds it.
    if (repostsSelect) {
      repostsSelect.value = 'hide';
      repostsSelect.dispatchEvent(new Event('change'));
    }
    expect(getPeople()['10']).toEqual({ handle: 'Alice', quotes: 'collapse', reposts: 'hide' });

    // Clearing Quotes back to default via its menu drops only Quotes.
    if (quotesSelect) {
      quotesSelect.value = 'default';
      quotesSelect.dispatchEvent(new Event('change'));
    }
    expect(getPeople()['10']).toEqual({ handle: 'Alice', reposts: 'hide' });

    // Clicking remove clears all rules for that account at once.
    view.querySelector<HTMLButtonElement>('[data-key="person|10|remove"]')?.click();
    expect(getPeople()['10']).toBeUndefined();
    expect(getPeople()['20']).toEqual({ handle: 'Bob', reposts: 'show' });

    // Empty state.
    updatePeople(() => ({}));
    expect(peopleRules().textContent).toContain('No rules yet.');
  });

  it('reports Off on the People page status only when both people and reposts are off', () => {
    const page = pages.find((p) => p.id === 'people');
    const bothOff = resolve(
      { features: { people: { on: false }, reposts: { on: false } } },
      features,
    );
    const onlyReposts = resolve(
      { features: { people: { on: false }, reposts: { on: true } } },
      features,
    );
    expect(page?.status(bothOff, { rules: 3, menus: {}, version: '1.2.0' })).toBe('Off');
    expect(page?.status(onlyReposts, { rules: 1, menus: {}, version: '1.2.0' })).toBe('1 rule');
  });
});
