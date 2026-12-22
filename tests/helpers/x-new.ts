// Markup shaped like the rows of X's new web client, with invented accounts.
import { h } from '../../src/core/dom.ts';

const SVG = 'http://www.w3.org/2000/svg';

/** One of X's named icons, drawn in place or pointing at a shared one. */
export function iconEl(name: string, shared = false): Element {
  const svg = document.createElementNS(SVG, 'svg');
  if (shared) {
    const use = document.createElementNS(SVG, 'use');
    use.setAttribute('href', `#${name}`);
    svg.append(use);
  } else svg.setAttribute('data-icon', name);
  return svg;
}

let uid = 0;

/** A post quoted in another one: it has an address, but isn't a row's post. */
export const quote = (id: string, handle = 'quoted') =>
  h(
    'div',
    {
      'data-slot': 'embedded-tweet-frame',
      role: 'link',
      tabindex: '0',
      'data-navigation-stop': '',
      'data-href': `/${handle}/status/${id}`,
    },
    h('article', { role: 'none' }, 'Quoted words'),
  );

interface PostOptions {
  handle?: string;
  ad?: boolean;
  /** Handle in an "X reposted" line. */
  repostedBy?: string;
  quoting?: HTMLElement;
}

export function post(
  id: string,
  { handle = 'someone', ad, repostedBy, quoting }: PostOptions = {},
) {
  const u = `_r_${(uid++).toString(36)}_`;
  const social =
    repostedBy !== undefined &&
    h(
      'div',
      { id: `${u}-social` },
      h('span', {}, iconEl('icon-repost-fill')),
      h('div', {}, h('a', { href: `/${repostedBy}` }, 'A name'), ' reposted'),
    );
  return h(
    'div',
    {
      role: 'article',
      tabindex: '0',
      'data-navigation-stop': '',
      // X lists every id a post can have, whether or not the element is there.
      'aria-labelledby': `${u}-promoted ${u}-social ${u}-author ${u}-time`,
      'data-href': `/${handle}/status/${id}`,
    },
    h('a', { 'aria-hidden': 'true', href: `/${handle}/status/${id}`, tabindex: '-1' }),
    h(
      'article',
      { role: 'none' },
      social,
      h(
        'article',
        { role: 'none' },
        h('a', { id: `${u}-author`, href: `/${handle}` }, handle),
        ad
          ? h('a', { id: `${u}-promoted`, href: `/${handle}` }, 'Ad')
          : h('a', { id: `${u}-time`, href: `/${handle}/status/${id}` }, '2m'),
        h('div', {}, 'Some words'),
        quoting,
      ),
    ),
  );
}

/** The post a page is about: no address on it, whatever it quotes. */
export const focusedPost = (quoting?: HTMLElement) =>
  h(
    'div',
    { tabindex: '-1', 'data-navigation-stop': '' },
    h('article', {}, quoting, h('div', {}, 'The words the page is about')),
  );

export const showMore = () =>
  h('button', { type: 'button', 'data-navigation-stop': '' }, h('div', {}, 'More'));

/** A row at a place of the list: X gives the same content the same place when it comes back. */
export const rowAt = (index: number, ...content: Node[]) =>
  h('li', { 'data-index': index }, h('div', {}, h('div', {}, ...content)));

let index = 0;

/** A row further down than any before it. */
export const row = (...content: Node[]) => rowAt(index++, ...content);

export const timeline = (...rows: HTMLElement[]) => h('ul', {}, ...rows);

/** The left menu; the profile link is the one with the person icon. */
export const leftMenu = (handle: string, shared = false) =>
  h(
    'div',
    { 'data-app-frame-nav': '' },
    h(
      'nav',
      { 'aria-label': 'Primary' },
      h('a', { href: '/home' }, h('span', {}, iconEl('icon-home') as HTMLElement)),
      h('a', { href: `/${handle}` }, h('span', {}, iconEl('icon-person', shared) as HTMLElement)),
    ),
  );
