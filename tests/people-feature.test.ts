import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { skippedReplies, wouldFold } from '../src/core/collapse.ts';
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
    h('a', { href: `/${tweet.handle}/status/${tweet.id}` }, h('time')),
    extra.caret &&
      h('button', {
        type: 'button',
        'aria-haspopup': 'menu',
        'data-testid': 'caret',
      }),
  );
  return h('div', { 'data-testid': 'cellInnerDiv' }, article);
};

const viewerNav = (handle: string) =>
  h('nav', {}, h('a', { 'data-testid': 'AppTabBar_Profile_Link', href: `/${handle}` }));

const svgPath = (d: string) => {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  path.setAttribute('d', d);
  svg.append(path);
  return svg;
};

const menuItem = (
  label: string,
  opts: { testid?: string; paths?: string[]; link?: string } = {},
) => {
  const el = opts.link
    ? h('a', { role: 'menuitem', href: opts.link, 'data-testid': opts.testid })
    : h('div', { role: 'menuitem', tabindex: '0', 'data-testid': opts.testid });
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

beforeEach(() => {
  setXPage('old');
  setRepostsOn(false);
  updatePeople(() => ({}));
  updateMenus(() => ({}));
  vi.stubGlobal('matchMedia', () => ({ matches: false }));
  document.body.replaceChildren();
  document.body.style.backgroundColor = 'rgb(255, 255, 255)';
});

afterEach(() => {
  for (const stop of stops.splice(0)) stop();
  setXPage('old');
  setRepostsOn(false);
  updatePeople(() => ({}));
  updateMenus(() => ({}));
  vi.unstubAllGlobals();
  document.body.replaceChildren();
  document.body.style.backgroundColor = '';
  delete document.documentElement.dataset.elevenRoute;
});

describe('Rules for one person — posts filtering', () => {
  it('registers right after bots and before reposts and post-menus', () => {
    const ids = features.map((f) => f.id);
    expect(ids.indexOf('people')).toBe(ids.indexOf('bots') + 1);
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

  it('applies posts rules on X’s new client without touching post menus', async () => {
    setXPage('new');
    const quieted = makeTweet({ authorId: '1001', handle: 'QuietOne' });
    addTweets([quieted]);
    updatePeople(() => withPersonRule({}, '1001', 'QuietOne', 'posts', 'collapse'));

    const postEl = newPost(quieted.id, { handle: quieted.handle });
    const tab = h('button', {
      role: 'tab',
      'data-pinned-timeline': 'for-you',
      'aria-selected': 'true',
    });
    document.body.replaceChildren(tab, newTimeline(newRow(postEl)));
    start(peopleFeature, home);
    await settled();

    expect(postEl.dataset.elevenCollapsed).toBe('people');
    expect(postEl.dataset.elevenLabel).toBe('@QuietOne · quieted · show');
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
    if (viaClick) {
      caret.click();
    } else {
      caret.setAttribute('aria-expanded', 'true');
    }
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

  it('hides Reposts and Quote posts groups in Eleven’s menu when Reposts and quotes is off', async () => {
    const author = makeTweet({ authorId: '1001', handle: 'Alice' });
    addTweets([author]);
    setRepostsOn(false);
    start(peopleFeature, home);

    const { dropdown } = openMoreMenu(author, undefined, false);
    await settled();

    dropdown.querySelector<HTMLElement>('[data-eleven-people="rules"]')?.click();
    const dialog = document
      .getElementById('eleven-menu-host')
      ?.shadowRoot?.querySelector<HTMLElement>('.menu');
    const labels = [...(dialog?.querySelectorAll('.rule-label') ?? [])].map((el) => el.textContent);
    expect(labels).toEqual(['Posts']);
  });

  it('opens Eleven’s menu from Enter or Space on the row', async () => {
    const author = makeTweet({ authorId: '1001', handle: 'Alice' });
    addTweets([author]);
    start(peopleFeature, home);

    const { menu, dropdown } = openMoreMenu(author);
    await settled();

    let escaped = false;
    menu.addEventListener('keyup', (e) => {
      if ((e as KeyboardEvent).key === 'Escape') escaped = true;
    });

    const row = dropdown.querySelector<HTMLElement>('[data-eleven-people="rules"]');
    row?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    expect(escaped).toBe(true);
    expect(document.getElementById('eleven-menu-host')).not.toBeNull();
  });

  it('does not add the row on the reader’s own post, an ad, a Share menu, or a non-post menu', async () => {
    const own = makeTweet({ authorId: '3003', handle: 'Reader' });
    const ad = makeTweet({ authorId: '1001', handle: 'Sponsor', promoted: true });
    const normal = makeTweet({ authorId: '2002', handle: 'Alice' });
    addTweets([own, ad, normal]);
    start(peopleFeature, home);

    // Reader's own post (matched by viewer).
    let opened = openMoreMenu(own);
    await settled();
    expect(opened.dropdown.querySelector('[data-eleven-people]')).toBeNull();

    // Reader's own post (matched by pin row even without nav).
    const cell = cellFor(normal, { caret: true });
    document.body.replaceChildren(cell);
    cell.querySelector<HTMLElement>('[data-testid="caret"]')?.click();
    const ownDrop = h('div', { 'data-testid': 'Dropdown' }, menuItem('Pin', { testid: 'pin' }));
    document.body.append(h('div', { role: 'menu' }, h('div', {}, ownDrop)));
    await settled();
    expect(ownDrop.querySelector('[data-eleven-people]')).toBeNull();

    // Ad.
    opened = openMoreMenu(ad);
    await settled();
    expect(opened.dropdown.querySelector('[data-eleven-people]')).toBeNull();

    // Share menu on a normal post (button has SHARE_ICON, not data-testid="caret").
    const shareBtn = h('button', { type: 'button', 'aria-haspopup': 'menu' }, svgPath(SHARE_ICON));
    const article = h(
      'article',
      { 'data-testid': 'tweet' },
      h('a', { href: `/Alice/status/${normal.id}` }, h('time')),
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

  it('removes the added row when the feature stops', async () => {
    const author = makeTweet({ authorId: '1001', handle: 'Alice' });
    addTweets([author]);
    const stop = start(peopleFeature, home);

    const { dropdown } = openMoreMenu(author);
    await settled();
    expect(dropdown.querySelector('[data-eleven-people="rules"]')).not.toBeNull();

    stop();
    expect(dropdown.querySelector('[data-eleven-people="rules"]')).toBeNull();
  });
});

describe('People settings page editor', () => {
  it('lists all three rules per account, updates and clears them, and dims inactive features', () => {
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

    // Current values are reflected as checked.
    expect(
      view.querySelector('[data-key="person|10|posts|hide"]')?.getAttribute('aria-checked'),
    ).toBe('true');
    expect(
      view.querySelector('[data-key="person|10|reposts|default"]')?.getAttribute('aria-checked'),
    ).toBe('true');
    expect(
      view.querySelector('[data-key="person|10|quotes|collapse"]')?.getAttribute('aria-checked'),
    ).toBe('true');

    // Clearing Posts to Default leaves Quotes intact.
    view.querySelector<HTMLButtonElement>('[data-key="person|10|posts|default"]')?.click();
    expect(getPeople()['10']).toEqual({ handle: 'Alice', quotes: 'collapse' });

    // Changing Reposts adds it.
    view.querySelector<HTMLButtonElement>('[data-key="person|10|reposts|hide"]')?.click();
    expect(getPeople()['10']).toEqual({ handle: 'Alice', quotes: 'collapse', reposts: 'hide' });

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
