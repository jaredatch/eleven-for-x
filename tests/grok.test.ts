import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { present } from '../src/core/classes.ts';
import { settingsOn, supports } from '../src/core/feature.ts';
import { resolve } from '../src/core/settings.ts';
import grok from '../src/features/grok/index.ts';

const css = readFileSync('src/features/grok/style.css', 'utf8');

type IconKind = 'inline' | 'use';

const grokIcon = (kind: IconKind = 'inline') =>
  kind === 'inline'
    ? '<svg data-icon="icon-logo-grok" role="img" aria-hidden="true"><path d="M0 0"></path></svg>'
    : '<svg role="img" aria-hidden="true"><use href="#icon-logo-grok"></use></svg>';

const otherIcon = (name: string) =>
  `<svg data-icon="${name}" role="img" aria-hidden="true"><path d="M0 0"></path></svg>`;

const spriteIcon = (id: string) =>
  `<svg role="img" aria-hidden="true"><use href="#${id}"></use></svg>`;

const root = document.documentElement;
let rules: CSSStyleRule[] = [];

function setBody(html: string) {
  const parsed = new DOMParser().parseFromString(html, 'text/html');
  document.body.replaceChildren(...parsed.body.childNodes);
}

/** Sorted ids of every element matched by any hiding rule in src/features/grok/style.css. */
function matchedIds(subset: readonly CSSStyleRule[] = rules): string[] {
  const hits = new Set<Element>();
  for (const rule of subset) {
    for (const el of document.querySelectorAll(rule.selectorText)) hits.add(el);
  }
  return [...hits].map((el) => el.id).sort();
}

function isHidden(el: Element, subset: readonly CSSStyleRule[] = rules): boolean {
  return subset.some((rule) => el.matches(rule.selectorText));
}

function setClient(client: 'old' | 'new', options: string[] = []) {
  for (const { name } of [...root.attributes]) root.removeAttribute(name);
  if (client === 'new') root.dataset.elevenClient = 'new';
  root.classList.add('eleven', 'eleven-grok', ...options.map((o) => `eleven-grok--${o}`));
}

beforeEach(() => {
  localStorage.clear();
  document.head.replaceChildren();
  document.body.replaceChildren();
  const style = document.createElement('style');
  style.textContent = css;
  document.head.append(style);
  rules = [...(style.sheet?.cssRules ?? [])].filter(
    (rule): rule is CSSStyleRule => rule.type === 1,
  );
  expect(rules.length).toBeGreaterThanOrEqual(4);
  for (const rule of rules) {
    expect(rule.style.getPropertyValue('display')).toBe('none');
    expect(rule.style.getPropertyPriority('display')).toBe('important');
  }
});

afterEach(() => {
  for (const { name } of [...root.attributes]) root.removeAttribute(name);
  document.head.replaceChildren();
  document.body.replaceChildren();
});

describe('grok feature registration for X’s new client', () => {
  it('supports nav, posts and cards on the new client, leaving compose and search off', () => {
    expect(supports(grok, 'new')).toBe(true);
    expect(supports(grok, 'new', 'nav')).toBe(true);
    expect(supports(grok, 'new', 'posts')).toBe(true);
    expect(supports(grok, 'new', 'cards')).toBe(true);
    expect(supports(grok, 'new', 'compose')).toBe(false);
    expect(supports(grok, 'new', 'search')).toBe(false);

    const onNew = settingsOn(resolve({}, [grok]), [grok], 'new');
    expect(present(onNew, [grok]).classes).toEqual([
      'eleven',
      'eleven-grok',
      'eleven-grok--nav',
      'eleven-grok--posts',
      'eleven-grok--cards',
    ]);

    const onOld = settingsOn(resolve({}, [grok]), [grok], 'old');
    expect(present(onOld, [grok]).classes).toEqual([
      'eleven',
      'eleven-grok',
      'eleven-grok--nav',
      'eleven-grok--posts',
      'eleven-grok--cards',
      'eleven-grok--compose',
      'eleven-grok--search',
    ]);
  });
});

describe('grok.nav on X’s new client', () => {
  const navMarkup = (icon: IconKind = 'inline') => `
    <div data-app-frame-nav>
      <nav aria-label="Primary" class="flex flex-col">
        <a id="nav-home" href="/home">${otherIcon('icon-home')}<span>Home</span></a>
        <a id="nav-grok" href="/i/grok">${grokIcon(icon)}${otherIcon('icon-logo-grok-fill')}<span>Grok</span></a>
        <a id="nav-profile" href="/grok">${otherIcon('icon-person')}<span>Profile</span></a>
        <button id="nav-more" data-slot="xds-menu-trigger" type="button">More</button>
      </nav>
    </div>
    <aside>
      <nav aria-label="Footer">
        <a id="footer-tos" href="/tos">Terms</a>
      </nav>
    </aside>
  `;

  it('hides only the left menu link to /i/grok', () => {
    setClient('new', ['nav']);
    setBody(navMarkup());

    expect(matchedIds()).toEqual(['nav-grok']);
    expect(isHidden(document.getElementById('nav-grok')!)).toBe(true);
    expect(isHidden(document.getElementById('nav-home')!)).toBe(false);
    expect(isHidden(document.getElementById('nav-profile')!)).toBe(false);
    expect(isHidden(document.getElementById('nav-more')!)).toBe(false);
  });

  it('hides Grok links in menus with their single-item row wrapper, sparing normal menus', () => {
    setClient('new', ['nav']);
    setBody(`
      <div data-base-ui-portal>
        <div role="menu" data-slot="xds-menu-content">
          <div id="more-lists-row">
            <a id="more-lists" role="menuitem" data-slot="xds-menu-item" href="/i/lists">Lists</a>
          </div>
          <div id="more-grok-row">
            <a id="more-grok" role="menuitem" data-slot="xds-menu-item" href="/i/grok">Grok</a>
          </div>
          <a id="more-grok-direct" role="menuitem" href="https://x.com/i/grok">Grok direct</a>
        </div>
      </div>
      <div data-base-ui-portal>
        <div id="post-menu" role="menu" data-slot="xds-menu-content">
          <div id="pm-mute-row">
            <button id="pm-mute" role="menuitem" data-slot="xds-menu-item" type="button">Mute</button>
          </div>
          <div id="pm-profile-row">
            <a id="pm-profile" role="menuitem" data-slot="xds-menu-item" href="/grok">@grok</a>
          </div>
        </div>
      </div>
    `);

    expect(matchedIds()).toEqual(['more-grok', 'more-grok-direct', 'more-grok-row']);
    expect(isHidden(document.getElementById('more-lists-row')!)).toBe(false);
    expect(isHidden(document.getElementById('post-menu')!)).toBe(false);
    expect(isHidden(document.getElementById('pm-mute-row')!)).toBe(false);
    expect(isHidden(document.getElementById('pm-profile-row')!)).toBe(false);
    expect(isHidden(document.getElementById('pm-profile')!)).toBe(false);
  });

  it.each<IconKind>(['inline', 'use'])(
    'hides only Grok’s dock window (%s icon), sparing Chat even if Chat contains a Grok icon',
    (kind) => {
      setClient('new', ['nav']);
      setBody(`
        <div id="dock" data-slot="xds-dock">
          <div id="dock-grok" data-closed="" data-slot="xds-dock-window">
            <button id="dock-grok-launcher" type="button" data-slot="xds-dock-launcher">
              <span>${grokIcon(kind)}</span>
            </button>
            <div id="dock-grok-panel" data-closed="" hidden="" data-slot="xds-dock-panel" role="region"></div>
          </div>
          <div id="dock-chat" data-open="" data-slot="xds-dock-window">
            <button id="dock-chat-launcher" type="button" data-slot="xds-dock-launcher" data-panel-open="">
              <span>${otherIcon('icon-chat')}</span>
            </button>
            <div id="dock-chat-panel" data-open="" data-slot="xds-dock-panel" role="region">
              <button id="chat-msg-btn" type="button">${grokIcon(kind)}</button>
            </div>
          </div>
        </div>
      `);

      expect(matchedIds()).toEqual(['dock-grok']);
      expect(isHidden(document.getElementById('dock-chat')!)).toBe(false);
      expect(isHidden(document.getElementById('chat-msg-btn')!)).toBe(false);
    },
  );

  it('hides an open Grok dock window as a whole when nav is on, and leaves it intact when nav is off', () => {
    setBody(`
      <div data-slot="xds-dock">
        <div id="dock-grok-open" data-open="" data-slot="xds-dock-window">
          <button id="dock-grok-launcher" type="button" data-slot="xds-dock-launcher" data-panel-open="">
            <span>${grokIcon('inline')}</span>
          </button>
          <div id="dock-grok-panel" data-open="" data-slot="xds-dock-panel" role="region">
            <button id="dock-grok-inner" type="button">${grokIcon('inline')}</button>
          </div>
        </div>
      </div>
    `);

    // With nav on: the entire dock window is hidden (not just its launcher or an inner button).
    setClient('new', ['nav', 'posts', 'cards']);
    expect(matchedIds()).toEqual(['dock-grok-open']);

    // With nav off (and posts + cards on): nothing in the open Grok dock panel is hidden.
    setClient('new', ['posts', 'cards']);
    expect(matchedIds()).toEqual([]);
  });
});

describe('grok.posts on X’s new client', () => {
  const feedPost = (
    prefix: string,
    handle: string,
    id: string,
    opts: { icon?: IconKind; promoted?: boolean; body?: string; extra?: string } = {},
  ) => `
    <div id="${prefix}-wrap" role="article" data-href="/${handle}/status/${id}" data-navigation-stop="" tabindex="0"
      aria-labelledby="${prefix}-promoted ${prefix}-social ${prefix}-author ${prefix}-time ${prefix}-text">
      <a id="${prefix}-overlay" href="/${handle}/status/${id}" tabindex="-1"></a>
      <article role="none">
        <div>
          <div id="${prefix}-author">
            <a id="${prefix}-avatar" href="/${handle}">Avatar</a>
            <a id="${prefix}-name" href="/${handle}">${handle}</a>
            <a id="${prefix}-handle" href="/${handle}">@${handle}</a>
          </div>
          ${
            opts.promoted
              ? `<a id="${prefix}-promoted" href="/${handle}">Ad</a>`
              : `<a id="${prefix}-time" href="/${handle}/status/${id}">1h</a>`
          }
          <button id="${prefix}-more" data-slot="xds-menu-trigger" type="button">${spriteIcon('icon-more-dots-hor')}</button>
        </div>
        <div dir="auto" lang="en">
          <span id="${prefix}-text">${opts.body ?? 'Hello world'}</span>
        </div>
        ${opts.extra ?? ''}
        <div id="${prefix}-counts" role="group">
          <div data-engagement-action="reply"><button id="${prefix}-reply" type="button">${spriteIcon('icon-reply')}</button></div>
          <div data-engagement-action="retweet"><button id="${prefix}-repost" type="button">${spriteIcon('icon-repost')}</button></div>
          <div data-engagement-action="like"><button id="${prefix}-like" type="button">${spriteIcon('icon-heart')}</button></div>
          <div id="${prefix}-right-actions" class="flex shrink-0 items-center">
            <button id="${prefix}-grok-btn" type="button" class="x-engagement-button">
              <span class="x-engagement-pill">${grokIcon(opts.icon ?? 'inline')}</span>
            </button>
            <div id="${prefix}-bookmark-wrap">
              <span data-engagement-action="bookmark"><button id="${prefix}-bookmark" type="button">${spriteIcon('icon-bookmark')}</button></span>
            </div>
            <button id="${prefix}-share" data-slot="xds-menu-trigger" data-engagement-action="share" type="button">${spriteIcon('icon-share-ios')}</button>
          </div>
        </div>
      </article>
    </div>
  `;

  it.each<IconKind>(['inline', 'use'])(
    'hides Grok’s button in a feed post action bar (%s icon) and leaves siblings untouched',
    (kind) => {
      setClient('new', ['posts']);
      setBody(
        `<ul><li><div class="flex flex-col">${feedPost('p1', 'alice', '1001', { icon: kind })}</div></li></ul>`,
      );

      expect(matchedIds()).toEqual(['p1-grok-btn']);
      expect(isHidden(document.getElementById('p1-right-actions')!)).toBe(false);
      expect(isHidden(document.getElementById('p1-bookmark-wrap')!)).toBe(false);
      expect(isHidden(document.getElementById('p1-share')!)).toBe(false);
    },
  );

  it.each<IconKind>(['inline', 'use'])(
    'hides Grok’s button and its single-child span wrapper on the focused post (%s icon)',
    (kind) => {
      setClient('new', ['posts']);
      setBody(`
        <ul><li><div class="contents">
          <div data-navigation-stop="" tabindex="-1">
            <article>
              <div id="focus-header-actions" class="flex items-center gap-1">
                <span id="focus-sub-wrap"><a id="focus-sub" data-slot="xds-button" href="/alice/creator-subscriptions/subscribe">Subscribe</a></span>
                <span id="focus-grok-wrap" class="flex @max-[290px]/post:hidden">
                  <button id="focus-grok-btn" data-slot="xds-button" type="button">
                    <span class="x-button-slot">${grokIcon(kind)}</span>
                  </button>
                </span>
                <button id="focus-more" data-slot="xds-menu-trigger" type="button">${spriteIcon('icon-more-dots-hor')}</button>
              </div>
              <div dir="auto" lang="en">
                <span>Check <a id="focus-text-link" href="/i/grok">this</a> and <a id="focus-text-imagine" href="https://grok.com/imagine">imagine</a></span>
              </div>
            </article>
          </div>
        </div></li></ul>
      `);

      expect(matchedIds()).toEqual(['focus-grok-btn', 'focus-grok-wrap']);
      expect(isHidden(document.getElementById('focus-header-actions')!)).toBe(false);
      expect(isHidden(document.getElementById('focus-sub-wrap')!)).toBe(false);
      expect(isHidden(document.getElementById('focus-more')!)).toBe(false);
      expect(isHidden(document.getElementById('focus-text-link')!)).toBe(false);
      expect(isHidden(document.getElementById('focus-text-imagine')!)).toBe(false);
    },
  );

  it('hides Grok’s button inside a repost (nested article[role="none"])', () => {
    setClient('new', ['posts']);
    setBody(`
      <ul><li>
        <div role="article" data-href="/bob/status/2001" aria-labelledby="r1-promoted r1-social r1-author r1-time">
          <article role="none">
            <div id="r1-social"><a href="/alice">Alice reposted</a></div>
            <article role="none">
              <div id="r1-counts" role="group">
                <div class="flex shrink-0 items-center">
                  <button id="r1-grok-btn" type="button">${grokIcon('inline')}</button>
                  <button id="r1-share" data-engagement-action="share" type="button">${spriteIcon('icon-share-ios')}</button>
                </div>
              </div>
            </article>
          </article>
        </div>
      </li></ul>
    `);

    expect(matchedIds()).toEqual(['r1-grok-btn']);
    expect(isHidden(document.getElementById('r1-share')!)).toBe(false);
  });

  it('hides Grok/Imagine links under posts while sparing links written in post text and @grok author links', () => {
    setClient('new', ['posts']);
    setBody(`
      <ul><li><div class="flex flex-col">
        ${feedPost('g1', 'grok', '3001', {
          body: `Try <a id="body-grok" href="/i/grok">grok</a>, <a id="body-share" href="/i/grok/share/abc">share</a>, <a id="body-imagine" href="/i/imagine">imagine</a>, <a id="body-ext" href="https://grok.com/imagine/1">ext</a>, <a id="body-redir" href="/i/grok-redirect?x=1">redir</a>`,
          extra: `
            <div id="g1-attachments">
              <a id="att-grok" href="/i/grok">Ask Grok</a>
              <a id="att-share" href="/i/grok/share/xyz">Shared chat</a>
              <a id="att-imagine" href="/i/imagine/123">Imagine</a>
              <a id="att-ext-imagine" href="https://grok.com/imagine/456">Grok Imagine</a>
              <a id="att-redirect" href="/i/grok-redirect?id=1">Open in Grok</a>
              <a id="att-other-grok" href="https://grok.com/product/build">From grok.com</a>
            </div>
            <div data-slot="embedded-tweet-frame" role="link">
              <article>
                <div dir="auto" lang="en">
                  <span>Quoted <a id="quote-text-grok" href="/i/imagine">link</a></span>
                </div>
              </article>
            </div>
          `,
        })}
      </div></li></ul>
    `);

    expect(matchedIds()).toEqual([
      'att-ext-imagine',
      'att-grok',
      'att-imagine',
      'att-redirect',
      'att-share',
      'g1-grok-btn',
    ]);

    // @grok's own author and status links stay visible.
    for (const id of [
      'g1-overlay',
      'g1-avatar',
      'g1-name',
      'g1-handle',
      'g1-time',
      'att-other-grok',
      'body-grok',
      'body-share',
      'body-imagine',
      'body-ext',
      'body-redir',
      'quote-text-grok',
    ]) {
      expect(isHidden(document.getElementById(id)!), `${id} should not be hidden`).toBe(false);
    }
  });

  it('never touches ads (even from @grok, with a Grok button, Imagine link, or quoted post)', () => {
    setClient('new', ['posts']);
    setBody(`
      <ul>
        <li>
          <div class="flex flex-col">
            ${feedPost('ad1', 'grok', '4001', {
              promoted: true,
              extra: `
                <div id="ad1-attachments">
                  <a id="ad1-imagine" href="https://grok.com/imagine">Imagine ad</a>
                  <a id="ad1-product" href="https://grok.com/product/build">Build</a>
                </div>
                <div data-slot="embedded-tweet-frame" role="link">
                  <article>
                    <a id="ad1-quote-grok" href="/i/grok">Quoted grok</a>
                    <button id="ad1-quote-btn" type="button">${grokIcon('inline')}</button>
                  </article>
                </div>
              `,
            })}
            <div id="ad2-wrap" role="article" data-href="/sponsor/status/4003">
              <span id="ad2-promoted">Ad</span>
              <article role="none">
                <button id="ad2-grok-btn" type="button">${grokIcon('inline')}</button>
              </article>
            </div>
            ${feedPost('p2', 'carol', '4002')}
          </div>
        </li>
      </ul>
    `);

    // In the same multi-post row, the normal post's Grok button is hidden while both ads are untouched.
    expect(matchedIds()).toEqual(['p2-grok-btn']);
    for (const adId of ['ad1-wrap', 'ad2-wrap']) {
      const ad = document.getElementById(adId)!;
      for (const rule of rules) {
        expect(ad.querySelectorAll(rule.selectorText).length, `${adId} hit`).toBe(0);
      }
    }
  });
});

describe('grok.cards on X’s new client', () => {
  const hoverCard = (summaryHtml: string, followersPath = 'verified_followers') => `
    <div id="hc-portal" data-base-ui-portal>
      <div id="hc-pos">
        <div id="hc-popup">
          <div id="hc-banner"></div>
          <div id="hc-body" class="flex flex-col gap-3">
            <div id="hc-header">
              <button id="hc-chat" type="button">${otherIcon('icon-chat')}</button>
              <button id="hc-follow" type="button">Following</button>
            </div>
            <div id="hc-bio">Bio text</div>
            <div id="hc-counts">
              <a href="/alice/following">120 Following</a>
              <a href="/alice/${followersPath}">4.2K Followers</a>
            </div>
            ${summaryHtml}
          </div>
        </div>
      </div>
    </div>
  `;

  it.each<IconKind>(['inline', 'use'])(
    'hides the Profile Summary button and its single-child wrapper (%s icon)',
    (kind) => {
      setClient('new', ['cards']);
      setBody(
        hoverCard(`
          <div id="hc-summary-row" class="mt-3">
            <button id="hc-summary-btn" type="button">${grokIcon(kind)}<span>Profile Summary</span></button>
          </div>
        `),
      );

      expect(matchedIds()).toEqual(['hc-summary-btn', 'hc-summary-row']);
      for (const id of ['hc-portal', 'hc-popup', 'hc-body', 'hc-header', 'hc-chat', 'hc-follow']) {
        expect(isHidden(document.getElementById(id)!), `${id} should stay visible`).toBe(false);
      }
    },
  );

  it('handles a two-level wrapper (div > span > button), direct button, and /followers link', () => {
    setClient('new', ['cards']);
    setBody(
      hoverCard(`
        <div id="hc-outer" class="mt-3">
          <span id="hc-inner" class="flex">
            <button id="hc-btn" type="button">${grokIcon('inline')}<span>Profile Summary</span></button>
          </span>
        </div>
      `),
    );
    expect(matchedIds()).toEqual(['hc-btn', 'hc-inner', 'hc-outer']);
    expect(isHidden(document.getElementById('hc-body')!)).toBe(false);

    setBody(
      hoverCard(
        `<button id="hc-direct-btn" type="button">${grokIcon('use')}<span>Profile Summary</span></button>`,
        'followers',
      ),
    );
    expect(matchedIds()).toEqual(['hc-direct-btn']);
    expect(isHidden(document.getElementById('hc-body')!)).toBe(false);
  });

  it('does not hit menus or other popups inside [data-base-ui-portal]', () => {
    setClient('new', ['cards']);
    setBody(`
      <div id="menu-portal" data-base-ui-portal>
        <div role="menu" data-slot="xds-menu-content">
          <div id="menu-grok-row">
            <button id="menu-grok-btn" role="menuitem" data-slot="xds-menu-item" type="button">
              ${grokIcon('inline')}<span>Explain</span>
            </button>
          </div>
          <div id="menu-other-row">
            <button id="menu-other-btn" role="menuitem" data-slot="xds-menu-item" type="button">Mute</button>
          </div>
        </div>
      </div>
      <div id="tooltip-portal" data-base-ui-portal>
        <div>
          <button id="other-portal-btn" type="button">${grokIcon('inline')}</button>
        </div>
      </div>
    `);

    expect(matchedIds()).toEqual([]);
  });
});

describe('the Profile Summary button at the top of a profile', () => {
  const PATH = 'M12.745 20.54l10.97-8.19z';
  const old = `
    <div data-testid="primaryColumn">
      <div><button id="top"><svg><path d="${PATH}"></path></svg></button><button id="search"></button></div>
      <article data-testid="tweet"><button id="on-post"><svg><path d="${PATH}"></path></svg></button></article>
    </div>`;
  const fresh = `
    <main>
      <div><button id="top">${grokIcon('inline')}</button><button id="search"></button></div>
      <div><span id="logo">${grokIcon('inline')}</span><button id="translate">Show translation</button></div>
      <div role="article"><article><button id="on-post">${grokIcon('inline')}</button></article></div>
    </main>`;

  it.each([
    ['old', old],
    ['new', fresh],
  ] as const)(
    'goes with the one on profile cards, on profiles only (%s client)',
    (client, html) => {
      setClient(client, ['cards']);
      setBody(html);
      root.dataset.elevenRoute = 'profile';
      expect(matchedIds()).toEqual(['top']);
      root.dataset.elevenRoute = 'status';
      expect(matchedIds()).toEqual([]);
      setClient(client, ['nav']);
      root.dataset.elevenRoute = 'profile';
      expect(matchedIds()).toEqual([]);
    },
  );
});

describe('client isolation', () => {
  it('never matches new-client markup when data-eleven-client="new" is absent (old client)', () => {
    setClient('old', ['nav', 'posts', 'cards']);
    setBody(`
      <div data-app-frame-nav>
        <nav><a id="old-nav-grok" href="/i/grok">${grokIcon('inline')}</a></nav>
      </div>
      <div data-slot="xds-dock">
        <div id="old-dock-grok" data-slot="xds-dock-window">
          <button data-slot="xds-dock-launcher" type="button">${grokIcon('inline')}</button>
        </div>
      </div>
      <div role="article">
        <article role="none">
          <button id="old-post-grok" type="button">${grokIcon('inline')}</button>
        </article>
      </div>
      <div data-base-ui-portal>
        <div>
          <a href="/alice/following">10</a>
          <a href="/alice/verified_followers">20</a>
          <button id="old-card-grok" type="button">${grokIcon('inline')}</button>
        </div>
      </div>
    `);

    expect(matchedIds()).toEqual([]);
    expect(matchedIds(rules.slice(1))).toEqual([]);
  });

  it('keeps old-client rules working on old-client markup', () => {
    setClient('old', ['nav', 'posts', 'cards', 'compose', 'search']);
    const oldPath = '<svg><path d="M12.745 20.54l10.97-8.19z"></path></svg>';
    setBody(`
      <header><nav><a id="legacy-nav" href="/i/grok">Grok</a></nav></header>
      <div id="legacy-drawer" data-testid="GrokDrawer"></div>
      <article data-testid="tweet">
        <button id="legacy-post-btn" type="button">${oldPath}</button>
        <a id="legacy-post-link" href="/i/grok">Grok</a>
      </article>
      <div data-testid="HoverCard">
        <div><div><div id="legacy-card-row"><button type="button">${oldPath}</button></div></div></div>
      </div>
      <button id="legacy-compose" data-testid="grokImgGen" type="button"></button>
      <div data-testid="primaryColumn">
        <div><div id="legacy-search"><div data-testid="followups_search"></div></div></div>
      </div>
    `);

    expect(matchedIds()).toEqual([
      'legacy-card-row',
      'legacy-compose',
      'legacy-drawer',
      'legacy-nav',
      'legacy-post-btn',
      'legacy-post-link',
      'legacy-search',
    ]);
    expect(matchedIds(rules.slice(1))).toEqual([]);
  });
});
