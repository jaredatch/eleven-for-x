// X's markup, as the JS relies on it: the selectors more than one place uses, and helpers that
// read the page. A selector only one feature needs stays in that feature, and CSS selectors
// live in each feature's style.css. Prefer data-testid, roles and URL patterns: they don't
// change with the user's language. Never match visible text.

export const sel = {
  /** The left half of the page: the column that holds X's menu. The content starts at its right edge. */
  banner: 'header[role="banner"]',
  /** The list of links in the left menu: Home, Notifications … More. */
  menuNav: 'header[role="banner"] nav',
  /** The left menu panel: position: fixed, inside a placeholder that reserves its width. */
  menuPanel: 'header[role="banner"] > div > div',
  /** The box in main that holds both columns, or X's spinner while a page's code loads. */
  mainInner: 'main[role="main"] > div',
  primaryColumn: '[data-testid="primaryColumn"]',
  /** One virtualized timeline row. */
  cell: '[data-testid="cellInnerDiv"]',
  tweet: 'article[data-testid="tweet"]',
  /** "Reposted by", "Pinned", "Liked by" line above a tweet. */
  socialContext: '[data-testid="socialContext"]',
  /** Home's For you / Following / pinned list tabs. */
  homeTabs: '[data-testid="primaryColumn"] nav [role="tablist"]',
  userName: '[data-testid="User-Name"]',
  /** The profile card X shows when the pointer rests on a name, handle or avatar. */
  hoverCard: '[data-testid="HoverCard"]',
  /** A link card under a post: preview image, title and site, all one link. */
  card: '[data-testid="card.wrapper"]',
  /** A button that opens one of X's menus: a post's ⋯ and Share buttons among them. */
  menuButton: 'button[aria-haspopup="menu"]',
  /** The list of rows inside an open menu. */
  dropdown: '[role="menu"] [data-testid="Dropdown"]',
} as const;

/**
 * Matches one of the new client's named icons (`icon-person`), which it draws either in place or
 * by pointing at a shared one.
 */
export const icon = (name: string) => `:is(svg[data-icon="${name}"], use[href="#${name}"])`;

/** Home's For you / Following / pinned list tabs on X's new client. */
export const newHomeTab = (name?: 'for-you' | 'following') =>
  name ? `[role="tab"][data-pinned-timeline="${name}"]` : '[role="tab"][data-pinned-timeline]';

/** The logged-in user's handle, from the profile link in the old client's main menu. */
export function viewerHandle(): string | undefined {
  return document
    .querySelector('[data-testid="AppTabBar_Profile_Link"]')
    ?.getAttribute('href')
    ?.slice(1)
    .toLowerCase();
}

/** Index of the selected Home tab: 0 For you, 1 Following, 2+ pinned lists. */
export function selectedHomeTab(): number {
  const tabs = document.querySelectorAll(`${sel.homeTabs} > div > [role="tab"]`);
  return [...tabs].findIndex((tab) => tab.getAttribute('aria-selected') === 'true');
}

/** How the icon of a post's Share button starts: the one thing that tells its menu from others. */
export const SHARE_ICON = 'M12 2.59l5.7 5.7-1.41 1.42L13 6.41V16h-2';
