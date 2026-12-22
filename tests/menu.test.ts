import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { apply, applyCached, present } from '../src/core/classes.ts';
import { settingsOn, supports } from '../src/core/feature.ts';
import { resolve } from '../src/core/settings.ts';
import menu from '../src/features/menu/index.ts';
import { setXPage } from '../src/x/page.ts';

/** Expands one level of CSS nesting so jsdom's CSSOM can parse the old-client rules too. */
function flattenNesting(css: string): string {
  const clean = css.replace(/\/\*[\s\S]*?\*\//g, '');
  const out: string[] = [];
  let i = 0;
  const readBlock = () => {
    const start = i;
    while (i < clean.length && clean[i] !== '{') i++;
    const selector = clean.slice(start, i).trim();
    if (i >= clean.length) return null;
    i++; // skip '{'
    const bodyStart = i;
    let depth = 1;
    while (i < clean.length && depth > 0) {
      if (clean[i] === '{') depth++;
      else if (clean[i] === '}') depth--;
      i++;
    }
    return { selector, body: clean.slice(bodyStart, i - 1) };
  };
  const splitSelectors = (list: string): string[] => {
    const parts: string[] = [];
    let paren = 0;
    let start = 0;
    for (let j = 0; j < list.length; j++) {
      if (list[j] === '(') paren++;
      else if (list[j] === ')') paren--;
      else if (list[j] === ',' && paren === 0) {
        parts.push(list.slice(start, j).trim());
        start = j + 1;
      }
    }
    parts.push(list.slice(start).trim());
    return parts.filter(Boolean);
  };
  while (i < clean.length) {
    const block = readBlock();
    if (!block?.selector) break;
    if (!block.body.includes('{')) {
      out.push(`${block.selector} {${block.body}}`);
      continue;
    }
    const inner = block.body;
    let k = 0;
    while (k < inner.length) {
      const sStart = k;
      while (k < inner.length && inner[k] !== '{') k++;
      if (k >= inner.length) break;
      const childSel = inner.slice(sStart, k).trim();
      const bStart = ++k;
      while (k < inner.length && inner[k] !== '}') k++;
      const decls = inner.slice(bStart, k++);
      const expanded = splitSelectors(childSel)
        .map((s) => (s.includes('&') ? s.replace(/&/g, block.selector) : `${block.selector} ${s}`))
        .join(', ');
      out.push(`${expanded} {${decls}}`);
    }
  }
  return out.join('\n');
}

const rawCss = readFileSync('src/features/menu/style.css', 'utf8');
const flatCss = flattenNesting(rawCss);

type IconKind = 'inline' | 'use';

const icon = (name: string, kind: IconKind = 'inline') =>
  kind === 'inline'
    ? `<svg data-icon="${name}" role="img" aria-hidden="true"><path d="M0 0"></path></svg>`
    : `<svg role="img" aria-hidden="true"><use href="#${name}"></use></svg>`;

const root = document.documentElement;
let allRules: CSSStyleRule[] = [];
let hidingRules: CSSStyleRule[] = [];
let newClientRules: CSSStyleRule[] = [];
let newClientWidthRules: CSSStyleRule[] = [];

function setBody(html: string) {
  const parsed = new DOMParser().parseFromString(html, 'text/html');
  document.body.replaceChildren(...parsed.body.childNodes);
}

/** Sorted ids of every element matched by any hiding rule in the subset. */
function matchedIds(subset: readonly CSSStyleRule[] = hidingRules): string[] {
  const hits = new Set<Element>();
  for (const rule of subset) {
    for (const el of document.querySelectorAll(rule.selectorText)) hits.add(el);
  }
  return [...hits].map((el) => el.id).sort();
}

function isHidden(el: Element, subset: readonly CSSStyleRule[] = hidingRules): boolean {
  return subset.some((rule) => el.matches(rule.selectorText));
}

function setClient(client: 'old' | 'new', options: string[] = []) {
  for (const { name } of [...root.attributes]) root.removeAttribute(name);
  if (client === 'new') root.dataset.elevenClient = 'new';
  root.classList.add('eleven', 'eleven-menu', ...options.map((o) => `eleven-menu--${o}`));
}

const navMarkup = (profileHandle = 'alice') => `
  <div data-app-frame-nav>
    <nav aria-label="Primary" class="flex flex-col">
      <a id="nav-home" href="/home">${icon('icon-home')}${icon('icon-home-fill')}<span data-label="Home">Home</span></a>
      <a id="nav-explore" href="/explore">${icon('icon-search')}${icon('icon-search-fill')}<span data-label="Explore">Explore</span></a>
      <a id="nav-notifications" href="/notifications">${icon('icon-bell')}${icon('icon-bell-fill')}<span data-label="Notifications">Notifications</span></a>
      <a id="nav-chat" href="/i/chat">${icon('icon-chat')}${icon('icon-chat-fill')}<span data-label="Chat">Chat</span></a>
      <a id="nav-messages" href="/messages">${icon('icon-chat')}${icon('icon-chat-fill')}<span data-label="Messages">Messages</span></a>
      <a id="nav-calls" href="/i/calls">${icon('icon-phone')}${icon('icon-phone-fill')}<span data-label="Calls">Calls</span></a>
      <a id="nav-grok" href="/i/grok">${icon('icon-logo-grok')}${icon('icon-logo-grok-fill')}<span data-label="Grok">Grok</span></a>
      <a id="nav-premium" href="/i/premium">${icon('icon-verified-premium')}${icon('icon-verified-premium-fill')}<span data-label="Subscription">Subscription</span></a>
      <a id="nav-premium-signup" href="/i/premium_sign_up?referring_page=sidebar">${icon('icon-verified-premium')}<span data-label="Premium">Premium</span></a>
      <a id="nav-verified-orgs" href="/i/verified-orgs-signup">${icon('icon-verified-premium')}<span data-label="Verified Orgs">Verified Orgs</span></a>
      <a id="nav-money" href="/i/money">${icon('icon-xmoney')}${icon('icon-xmoney-fill')}<span data-label="Money">Money</span></a>
      <a id="nav-history" href="/i/history">${icon('icon-bookmark', 'use')}${icon('icon-bookmark-fill')}<span data-label="History">History</span></a>
      <a id="nav-creator-studio" href="/i/jf/creators/studio">${icon('icon-rocket')}${icon('icon-rocket-fill')}<span data-label="Creator Studio">Creator Studio</span></a>
      <a id="nav-creator-studio-sub" href="/i/jf/creators/studio/home">${icon('icon-rocket')}<span data-label="Studio">Studio</span></a>
      <a id="nav-articles" href="/compose/articles">${icon('icon-articles')}${icon('icon-articles-fill')}<span data-label="Articles">Articles</span></a>
      <a id="nav-profile" href="/${profileHandle}">${icon('icon-person')}${icon('icon-person-fill')}<span data-label="Profile">Profile</span></a>
      <button id="nav-more" data-slot="xds-menu-trigger" aria-haspopup="menu" type="button">
        ${icon('icon-more-dots-hor-circle')}<span data-label="More">More</span>
      </button>
    </nav>
  </div>
`;

const moreMenuMarkup = () => `
  <div data-base-ui-portal>
    <div id="more-menu" role="menu" data-slot="xds-menu-content">
      <div id="mm-lists-row"><a id="mm-lists" role="menuitem" data-slot="xds-menu-item" href="/i/lists">Lists</a></div>
      <div id="mm-bookmarks-row"><a id="mm-bookmarks" role="menuitem" data-slot="xds-menu-item" href="/i/bookmarks">Bookmarks</a></div>
      <div id="mm-settings-row"><a id="mm-settings" role="menuitem" data-slot="xds-menu-item" href="/settings">Settings</a></div>
      <div id="mm-explore-row"><a id="mm-explore" role="menuitem" data-slot="xds-menu-item" href="/explore">Explore</a></div>
      <div id="mm-chat-row"><a id="mm-chat" role="menuitem" data-slot="xds-menu-item" href="/i/chat">Chat</a></div>
      <div id="mm-messages-row"><a id="mm-messages" role="menuitem" data-slot="xds-menu-item" href="/messages">Messages</a></div>
      <div id="mm-calls-row"><a id="mm-calls" role="menuitem" data-slot="xds-menu-item" href="/i/calls">Calls</a></div>
      <div id="mm-premium-row"><a id="mm-premium" role="menuitem" data-slot="xds-menu-item" href="/i/premium">Subscription</a></div>
      <div id="mm-premium-signup-row"><a id="mm-premium-signup" role="menuitem" data-slot="xds-menu-item" href="/i/premium_sign_up">Premium</a></div>
      <div id="mm-verified-orgs-row"><a id="mm-verified-orgs" role="menuitem" data-slot="xds-menu-item" href="/i/verified-orgs">Verified Orgs</a></div>
      <div id="mm-money-row"><a id="mm-money" role="menuitem" data-slot="xds-menu-item" href="/i/money">Money</a></div>
      <div id="mm-creator-studio-row"><a id="mm-creator-studio" role="menuitem" data-slot="xds-menu-item" href="/i/jf/creators/studio">Creator Studio</a></div>
      <div id="mm-articles-row"><a id="mm-articles" role="menuitem" data-slot="xds-menu-item" href="/compose/articles">Articles</a></div>
      <div id="mm-history-row"><a id="mm-history" role="menuitem" data-slot="xds-menu-item" href="/i/history">History</a></div>
      <div id="mm-grok-row"><a id="mm-grok" role="menuitem" data-slot="xds-menu-item" href="/i/grok">Grok</a></div>
      <div id="mm-near-miss-row"><a id="mm-near-miss" role="menuitem" data-slot="xds-menu-item" href="/explore-something">@explore-something</a></div>
      <div id="mm-multi-wrap">
        <a id="mm-multi-money" role="menuitem" href="/i/money">Money</a>
        <a id="mm-multi-keep" role="menuitem" href="/i/lists">Lists</a>
      </div>
    </div>
  </div>
`;

beforeEach(() => {
  localStorage.clear();
  document.head.replaceChildren();
  document.body.replaceChildren();
  const style = document.createElement('style');
  style.textContent = flatCss;
  document.head.append(style);
  allRules = [...(style.sheet?.cssRules ?? [])].filter(
    (rule): rule is CSSStyleRule => rule.type === 1,
  );
  hidingRules = allRules.filter(
    (rule) =>
      rule.style.getPropertyValue('display') === 'none' &&
      rule.style.getPropertyPriority('display') === 'important',
  );
  newClientRules = hidingRules.filter((rule) =>
    rule.selectorText.includes('[data-eleven-client="new"]'),
  );
  newClientWidthRules = allRules.filter(
    (rule) =>
      rule.selectorText.includes('[data-eleven-client="new"]') &&
      rule.selectorText.includes('eleven-menu--column-'),
  );
  expect(newClientRules.length).toBe(3);
  expect(newClientWidthRules.length).toBe(2);
});

afterEach(() => {
  setXPage('old');
  for (const { name } of [...root.attributes]) root.removeAttribute(name);
  document.head.replaceChildren();
  document.body.replaceChildren();
});

describe('menu feature registration for X’s new client', () => {
  const supported = [
    'explore',
    'chat',
    'calls',
    'premium',
    'money',
    'creatorStudio',
    'articles',
    'history',
    'chatDrawer',
    'eleven',
    'column',
  ] as const;

  it('supports every option on the new client, including column width', () => {
    expect(menu.newClient).toBe(true);
    expect(supports(menu, 'new')).toBe(true);
    for (const key of supported) expect(supports(menu, 'new', key), key).toBe(true);

    const onNew = settingsOn(resolve({}, [menu]), [menu], 'new');
    expect(present(onNew, [menu]).classes).toEqual([
      'eleven',
      'eleven-menu',
      'eleven-menu--explore',
      'eleven-menu--calls',
      'eleven-menu--premium',
      'eleven-menu--money',
      'eleven-menu--creator-studio',
      'eleven-menu--articles',
      'eleven-menu--column-condensed',
    ]);

    const onOld = settingsOn(resolve({}, [menu]), [menu], 'old');
    expect(present(onOld, [menu]).classes).toContain('eleven-menu--column-condensed');
  });

  /** The new client's menu, `row` px of each item showing out of the 232 it has when open. */
  function drawMenu(labels: Record<string, number>, row = 232) {
    setBody(
      `<div data-app-frame-nav><div id="side"><div><nav style="padding: 12px" aria-label="Primary">${Object.keys(
        labels,
      )
        .map((l) => `<a href="/${l}"><span id="${l}">${l}</span></a>`)
        .join('')}</nav></div></div></div>`,
    );
    const size = (el: Element | null, sizes: Record<string, number>) => {
      for (const [k, value] of Object.entries(sizes)) Object.defineProperty(el, k, { value });
    };
    const side = row === 48 ? 72 : 256;
    size(document.getElementById('side'), { offsetWidth: side });
    size(document.querySelector('nav'), { clientWidth: side });
    for (const [l, width] of Object.entries(labels)) {
      size(document.querySelector(`a[href="/${l}"]`), { offsetWidth: row, offsetHeight: 48 });
      const pill = document.getElementById(l) as HTMLElement;
      pill.getBoundingClientRect = () => new DOMRect(0, 0, Math.min(48 + width, row), 48);
    }
  }

  function runCondensed() {
    let resized = (_: { target: Element }[]) => {};
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(callback: typeof resized) {
          resized = callback;
        }
        observe(target: Element) {
          resized([{ target }]);
        }
        disconnect() {}
      },
    );
    setXPage('new');
    apply(present(settingsOn(resolve({}, [menu]), [menu], 'new'), [menu]), 'new');
    const state = settingsOn(resolve({}, [menu]), [menu], 'new').features.menu;
    const cleanup = menu.run?.({
      options: state?.options as never,
      watch: (selector, callback) => {
        for (const el of document.querySelectorAll<HTMLElement>(selector)) callback(el);
      },
      onRoute: vi.fn(),
      onData: vi.fn(),
      signal: new AbortController().signal,
    });
    const resize = () => resized([{ target: document.querySelector('nav') as HTMLElement }]);
    return { cleanup, resize };
  }
  /** What the next page starts with too. Nothing is left on <html> itself, which X wipes. */
  const width = () => {
    expect(root.style.getPropertyValue('--eleven-menu-width')).toBe('');
    const kept = JSON.parse(localStorage.getItem('eleven:presentation:new') ?? '{}').measured;
    const css = document.getElementById('eleven-vars')?.textContent ?? '';
    const value = /--eleven-menu-width:([^;]*);/.exec(css)?.[1] ?? '';
    expect(kept?.['--eleven-menu-width'] ?? '').toBe(value);
    return value;
  };

  it('caps the condensed menu to its widest item', () => {
    drawMenu({ home: 81, notifications: 138.4 });
    const { cleanup, resize } = runCondensed();
    expect(width()).toBe('211px');
    drawMenu({ home: 81, benachrichtigungen: 170 });
    resize();
    expect(width()).toBe('242px');
    // An item X moves into More doesn't pull the page back in.
    drawMenu({ home: 81 });
    resize();
    expect(width()).toBe('242px');
    if (typeof cleanup === 'function') cleanup();
    expect(width()).toBe('');
  });

  it('starts the next page with that width, whatever settings change meanwhile', () => {
    drawMenu({ home: 81, benachrichtigungen: 170 });
    const { cleanup } = runCondensed();
    apply({ classes: ['eleven'], vars: {} }, 'new');
    expect(width()).toBe('242px');
    document.getElementById('eleven-vars')?.replaceChildren();
    applyCached('new');
    expect(width()).toBe('242px');
    if (typeof cleanup === 'function') cleanup();
    expect(width()).toBe('');
  });

  it('measures again once X’s font has loaded', () => {
    const fonts = new EventTarget();
    Object.defineProperty(document, 'fonts', { value: fonts, configurable: true });
    try {
      drawMenu({ home: 81, notifications: 120 });
      const { cleanup } = runCondensed();
      expect(width()).toBe('192px');
      drawMenu({ home: 81, notifications: 139 });
      fonts.dispatchEvent(new Event('loadingdone'));
      expect(width()).toBe('211px');
      if (typeof cleanup === 'function') cleanup();
    } finally {
      Reflect.deleteProperty(document, 'fonts');
    }
  });

  it('measures nothing until X’s menu is open: not as icons, nor on its way from them', () => {
    drawMenu({ home: 81, notifications: 139 }, 48);
    const { cleanup, resize } = runCondensed();
    expect(width()).toBe('');
    drawMenu({ home: 81, notifications: 139 }, 80);
    resize();
    expect(width()).toBe('');
    drawMenu({ home: 81, notifications: 139 });
    resize();
    expect(width()).toBe('211px');
    if (typeof cleanup === 'function') cleanup();
  });
});

describe('menu width (column) on X’s new client', () => {
  const rulesOn = (id: string) => {
    const el = document.getElementById(id) as HTMLElement;
    return newClientWidthRules.filter((rule) => el.matches(rule.selectorText));
  };
  const draw = () =>
    setBody(`
      <div id="frame" data-app-frame-nav>
        <div id="side"><div id="rail"><nav id="menu" aria-label="Primary"></nav></div></div>
      </div>
    `);

  it('uses X’s own switch for icons, on the menu’s box and nothing else', () => {
    draw();
    setClient('new', ['column-icons']);
    const [rule, ...others] = rulesOn('side');
    expect(others).toEqual([]);
    expect(rule?.style.getPropertyValue('--x-sidebar-open').trim()).toBe('0');
    expect(rule?.style.getPropertyPriority('--x-sidebar-open')).toBe('important');
    for (const id of ['frame', 'rail', 'menu']) expect(rulesOn(id), id).toEqual([]);
  });

  it('only caps the width for condensed, so X’s icons-only menu keeps its own', () => {
    draw();
    setClient('new', ['column-condensed']);
    const [rule, ...others] = rulesOn('side');
    expect(others).toEqual([]);
    expect(rule?.style.getPropertyValue('max-width')).toContain('--eleven-menu-width');
    expect(rule?.style.getPropertyValue('width')).toBe('');
  });

  it('leaves the default width and the old client alone', () => {
    draw();
    setClient('new', ['column-default']);
    expect(rulesOn('side')).toEqual([]);
    for (const option of ['column-icons', 'column-condensed']) {
      setClient('old', [option]);
      expect(rulesOn('side'), option).toEqual([]);
    }
  });
});

describe('left menu items on X’s new client', () => {
  const cases: [string, string[]][] = [
    ['explore', ['nav-explore']],
    ['chat', ['nav-chat', 'nav-messages']],
    ['calls', ['nav-calls']],
    ['premium', ['nav-premium', 'nav-premium-signup', 'nav-verified-orgs']],
    ['money', ['nav-money']],
    ['creator-studio', ['nav-creator-studio', 'nav-creator-studio-sub']],
    ['articles', ['nav-articles']],
    ['history', ['nav-history']],
  ];

  it.each(cases)('option %s hides only its own link(s) in the left menu', (opt, expected) => {
    setClient('new', [opt]);
    setBody(navMarkup());

    expect(matchedIds()).toEqual([...expected].sort());
    for (const kept of ['nav-home', 'nav-notifications', 'nav-grok', 'nav-profile', 'nav-more']) {
      expect(isHidden(document.getElementById(kept)!), `${kept} should stay visible`).toBe(false);
    }
  });
});

describe('More menu items on X’s new client', () => {
  const cases: [string, string[]][] = [
    ['explore', ['mm-explore', 'mm-explore-row']],
    ['chat', ['mm-chat', 'mm-chat-row', 'mm-messages', 'mm-messages-row']],
    ['calls', ['mm-calls', 'mm-calls-row']],
    [
      'premium',
      [
        'mm-premium',
        'mm-premium-row',
        'mm-premium-signup',
        'mm-premium-signup-row',
        'mm-verified-orgs',
        'mm-verified-orgs-row',
      ],
    ],
    ['money', ['mm-money', 'mm-money-row', 'mm-multi-money']],
    ['creator-studio', ['mm-creator-studio', 'mm-creator-studio-row']],
    ['articles', ['mm-articles', 'mm-articles-row']],
    ['history', ['mm-history', 'mm-history-row']],
  ];

  it.each(cases)(
    'option %s hides the link and its single-child row wrapper without touching siblings or multi-item wrappers',
    (opt, expected) => {
      setClient('new', [opt]);
      setBody(moreMenuMarkup());

      expect(matchedIds()).toEqual([...expected].sort());
      for (const kept of [
        'more-menu',
        'mm-lists-row',
        'mm-bookmarks-row',
        'mm-settings-row',
        'mm-grok-row',
        'mm-near-miss-row',
        'mm-multi-wrap',
        'mm-multi-keep',
      ]) {
        expect(isHidden(document.getElementById(kept)!), `${kept} should stay visible`).toBe(false);
      }
    },
  );
});

describe('near misses on X’s new client', () => {
  const allOptions = [
    'explore',
    'chat',
    'calls',
    'premium',
    'money',
    'creator-studio',
    'articles',
    'history',
    'chat-drawer',
  ];

  it('spares profiles like /explore-something, reader profile links, footer nav, and links inside posts', () => {
    setClient('new', allOptions);
    setBody(`
      <div data-app-frame-nav>
        <nav aria-label="Primary" class="flex flex-col">
          <a id="nav-home" href="/home">Home</a>
          <a id="nav-profile-explore" href="/explore-something">Profile</a>
          <a id="nav-profile-messages" href="/messages-bot">Messages Bot</a>
          <a id="nav-profile-sub" href="/explore/tabs/for-you">Explore Tab</a>
        </nav>
      </div>
      <main>
        <div role="article" data-href="/alice/status/1001">
          <article role="none">
            <div dir="auto" lang="en">
              <a id="post-explore" href="/explore">Explore</a>
              <a id="post-chat" href="/i/chat">Chat</a>
              <a id="post-messages" href="/messages">Messages</a>
              <a id="post-calls" href="/i/calls">Calls</a>
              <a id="post-premium" href="/i/premium">Premium</a>
              <a id="post-money" href="/i/money">Money</a>
              <a id="post-studio" href="/i/jf/creators/studio">Studio</a>
              <a id="post-articles" href="/compose/articles">Articles</a>
              <a id="post-history" href="/i/history">History</a>
            </div>
          </article>
        </div>
      </main>
      <aside>
        <nav aria-label="Footer">
          <a id="footer-explore" href="/explore">Explore</a>
          <a id="footer-premium" href="/i/premium">Premium</a>
          <a id="footer-tos" href="https://x.com/tos">Terms</a>
        </nav>
      </aside>
    `);

    expect(matchedIds()).toEqual([]);
  });
});

describe('floating Chat button (chatDrawer) on X’s new client', () => {
  const dockMarkup = (kind: IconKind = 'inline', opts: { unread?: boolean; open?: boolean } = {}) =>
    `
    <div id="dock" data-slot="xds-dock">
      <div id="dock-grok" data-open="" data-slot="xds-dock-window">
        <button id="dock-grok-launcher" type="button" data-slot="xds-dock-launcher" data-panel-open="">
          <span>${icon('icon-logo-grok', kind)}</span>
        </button>
        <div id="dock-grok-panel" data-open="" data-slot="xds-dock-panel" role="region">
          <button id="grok-inner-chat-btn" type="button">${icon('icon-chat', kind)}</button>
        </div>
      </div>
      <div id="dock-chat" ${opts.open ? 'data-open=""' : 'data-closed=""'} data-slot="xds-dock-window">
        <button id="dock-chat-launcher" type="button" data-slot="xds-dock-launcher" ${opts.open ? 'data-panel-open=""' : ''}>
          <span class="relative flex">
            ${icon('icon-chat', kind)}
            <span id="dock-chat-badge" aria-hidden="true">${opts.unread ? '<span>3</span>' : ''}</span>
          </span>
        </button>
        <div id="dock-chat-panel" ${opts.open ? 'data-open=""' : 'data-closed="" hidden=""'} data-slot="xds-dock-panel" role="region">
          <div id="dock-chat-msg">New message</div>
        </div>
      </div>
      <div id="dock-empty" data-slot="xds-dock-item"></div>
    </div>
  `;

  it.each<IconKind>(['inline', 'use'])(
    'hides only Chat’s dock window (%s icon), sparing Grok even if Grok’s panel contains icon-chat',
    (kind) => {
      setClient('new', ['chat-drawer']);
      setBody(dockMarkup(kind));

      expect(matchedIds()).toEqual(['dock-chat']);
      expect(isHidden(document.getElementById('dock-grok')!)).toBe(false);
      expect(isHidden(document.getElementById('grok-inner-chat-btn')!)).toBe(false);
      expect(isHidden(document.getElementById('dock-empty')!)).toBe(false);
    },
  );

  it('keeps the whole Chat window hidden when unread messages arrive or the panel is open, without touching the left menu Chat link', () => {
    setClient('new', ['chat-drawer']);
    setBody(`${navMarkup()}${dockMarkup('inline', { unread: true, open: true })}`);

    expect(matchedIds()).toEqual(['dock-chat']);
    expect(isHidden(document.getElementById('nav-chat')!)).toBe(false);
    expect(isHidden(document.getElementById('dock-grok')!)).toBe(false);
  });

  it('leaves Chat’s dock window visible when chatDrawer is off, even if chat is hidden in the left menu', () => {
    setClient('new', ['chat', 'explore', 'calls', 'premium', 'money']);
    setBody(dockMarkup('inline', { unread: true }));

    expect(matchedIds()).toEqual([]);
  });
});

describe('Eleven link click area when trailing menu items are hidden', () => {
  const cleanups: (() => void)[] = [];

  beforeEach(() => {
    for (const target of [document, window]) {
      const add = target.addEventListener;
      const spy = vi.spyOn(target, 'addEventListener').mockImplementation(((
        ...args: Parameters<typeof add>
      ) => {
        add.apply(target, args);
        cleanups.push(() => target.removeEventListener(args[0], args[1], args[2]));
      }) as typeof add);
      cleanups.push(() => spy.mockRestore());
    }
  });

  afterEach(() => {
    for (const cleanup of cleanups.splice(0)) cleanup();
  });

  it('measures the Eleven row from the last visible item when trailing items match menu hiding rules', async () => {
    setClient('new', ['creator-studio', 'articles', 'history']);
    root.dataset.elevenRoute = 'home';
    setBody(`
      <div data-app-frame-nav>
        <nav aria-label="Primary" style="padding: 12px">
          <a id="t-home" href="/home"><span data-label="Home">Home</span></a>
          <a id="t-profile" href="/alice"><span data-label="Profile">Profile</span></a>
          <a id="t-studio" href="/i/jf/creators/studio"><span data-label="Creator Studio">Creator Studio</span></a>
          <a id="t-articles" href="/compose/articles"><span data-label="Articles">Articles</span></a>
          <a id="t-history" href="/i/history"><span data-label="History">History</span></a>
        </nav>
      </div>
    `);

    const nav = document.querySelector('nav') as HTMLElement;
    nav.getBoundingClientRect = () => new DOMRect(0, 0, 256, 300);

    // Lay out children as a real browser would: elements matched by display: none collapse to 0x0.
    let y = 12;
    for (const child of [...nav.children]) {
      if (isHidden(child)) {
        child.getBoundingClientRect = () => new DOMRect(0, 0, 0, 0);
      } else {
        const top = y;
        child.getBoundingClientRect = () => new DOMRect(12, top, 232, 48);
        y += 48;
      }
    }
    // Two visible items (Home: 12..60, Profile: 60..108); three trailing items hidden.
    expect(y).toBe(108);

    const toggle = vi.fn();
    const { startMenuLink } = await import('../src/content/nav.ts');
    startMenuLink(toggle);

    const click = (clientX: number, clientY: number) => {
      toggle.mockClear();
      nav.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX, clientY }));
      return toggle.mock.calls.length === 1;
    };

    // Eleven row sits right below Profile (108..156), not where it would have been after the 3 hidden items (252..300).
    expect(click(40, 108)).toBe(true);
    expect(click(40, 155)).toBe(true);
    expect(click(40, 156)).toBe(false);
    expect(click(40, 260)).toBe(false);

    // Hover tracks the shifted row too.
    nav.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: 40, clientY: 120 }));
    expect(nav.dataset.elevenHover).toBe('');
    nav.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: 40, clientY: 260 }));
    expect(nav.dataset.elevenHover).toBeUndefined();
  });

  it('matches the row width in both condensed and icons widths', async () => {
    setClient('new', ['column-condensed']);
    root.dataset.elevenRoute = 'home';
    setBody(`
      <div data-app-frame-nav>
        <nav aria-label="Primary" style="padding: 12px">
          <a id="w-home" href="/home"><span data-label="Home">Home</span></a>
          <button id="w-more" aria-haspopup="menu" type="button"><span data-label="More">More</span></button>
        </nav>
      </div>
    `);

    const nav = document.querySelector('nav') as HTMLElement;
    const home = document.getElementById('w-home') as HTMLElement;
    const more = document.getElementById('w-more') as HTMLElement;
    const toggle = vi.fn();
    const { startMenuLink } = await import('../src/content/nav.ts');
    startMenuLink(toggle);

    const click = (clientX: number, clientY: number) => {
      toggle.mockClear();
      nav.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX, clientY }));
      return toggle.mock.calls.length === 1;
    };

    // Condensed (12px of padding around 192px items: x 12..204).
    nav.getBoundingClientRect = () => new DOMRect(0, 0, 216, 300);
    home.getBoundingClientRect = () => new DOMRect(12, 12, 192, 48);
    more.getBoundingClientRect = () => new DOMRect(12, 60, 192, 48);
    expect(click(12, 120)).toBe(true);
    expect(click(203, 120)).toBe(true);
    expect(click(11, 120)).toBe(false);
    expect(click(204, 120)).toBe(false);

    // Icons (48px round items: x 12..60).
    setClient('new', ['column-icons']);
    nav.getBoundingClientRect = () => new DOMRect(0, 0, 80, 300);
    home.getBoundingClientRect = () => new DOMRect(12, 12, 48, 48);
    more.getBoundingClientRect = () => new DOMRect(12, 60, 48, 48);
    expect(click(12, 120)).toBe(true);
    expect(click(59, 120)).toBe(true);
    expect(click(64, 120)).toBe(false);
    expect(click(40, 156)).toBe(false);
  });
});

describe('client isolation', () => {
  const allOptions = [
    'explore',
    'chat',
    'calls',
    'premium',
    'money',
    'creator-studio',
    'articles',
    'history',
    'chat-drawer',
  ];

  it('never matches new-client rules when data-eleven-client="new" is absent (old client)', () => {
    setClient('old', allOptions);
    setBody(`
      ${navMarkup()}
      <div data-slot="xds-dock">
        <div id="old-dock-chat" data-slot="xds-dock-window">
          <button data-slot="xds-dock-launcher" type="button">${icon('icon-chat')}</button>
        </div>
      </div>
      ${moreMenuMarkup()}
    `);

    expect(matchedIds(newClientRules)).toEqual([]);
    // Only the old-client [role="menu"] rule hits the menu links (not their wrapper divs or the new nav/dock).
    expect(isHidden(document.getElementById('nav-explore')!)).toBe(false);
    expect(isHidden(document.getElementById('old-dock-chat')!)).toBe(false);
    expect(isHidden(document.getElementById('mm-explore-row')!)).toBe(false);
    expect(isHidden(document.getElementById('mm-explore')!)).toBe(true);
  });

  it('keeps old-client rules working on old-client markup', () => {
    setClient('old', allOptions);
    setBody(`
      <header role="banner">
        <nav>
          <a id="old-home" href="/home">Home</a>
          <a id="old-explore" href="/explore">Explore</a>
          <a id="old-chat" href="/i/chat">Chat</a>
          <a id="old-messages" href="/messages">Messages</a>
          <a id="old-calls" href="/i/calls">Calls</a>
          <a id="old-premium" href="/i/premium">Premium</a>
          <a id="old-premium-signup" href="/i/premium_sign_up">Premium Sign Up</a>
          <a id="old-verified-orgs" href="/i/verified-orgs">Verified Orgs</a>
          <a id="old-money" href="/i/money">Money</a>
          <a id="old-studio" href="/i/jf/creators/studio">Studio</a>
          <a id="old-articles" href="/compose/articles">Articles</a>
          <a id="old-history" href="/i/history">History</a>
          <a id="old-profile" href="/explore-something">Profile</a>
        </nav>
      </header>
      <div id="old-chat-drawer" data-testid="chat-drawer-root"></div>
      <div id="old-dm-drawer" data-testid="DMDrawer"></div>
    `);

    expect(matchedIds()).toEqual([
      'old-articles',
      'old-calls',
      'old-chat',
      'old-chat-drawer',
      'old-dm-drawer',
      'old-explore',
      'old-history',
      'old-messages',
      'old-money',
      'old-premium',
      'old-premium-signup',
      'old-studio',
      'old-verified-orgs',
    ]);
    expect(matchedIds(newClientRules)).toEqual([]);
  });
});
