import { events, receive } from '../core/bridge.ts';
import { watch } from '../core/dom.ts';
import { sel } from '../x/selectors.ts';

/**
 * X's new client, as the left menu and the settings rely on it. Here until the page module for
 * that client has a place for them; core.css spells out the same two in its rules.
 */
export const newClientMenu = {
  /** The column that holds the menu, the Post button and the account button. */
  column: '[data-app-frame-nav]',
  /** The list of links in it. It scrolls when the window is too short for it. */
  nav: '[data-app-frame-nav] nav[aria-label]',
  /** What opens something of X's from the column: More, the account, the composer. */
  openers: '[data-app-frame-nav] button[aria-haspopup], #sidebar-compose-post',
} as const;

const page = document.documentElement;
const onNewClient = () => page.dataset.elevenClient === 'new';
/** The route is only marked where Eleven runs, so it tells whether the link is drawn there. */
const newClientRuns = () => onNewClient() && page.dataset.elevenRoute !== undefined;
/** The height of one of X's items on the new client, and of the link's (core.css). */
const NEW_ROW = 48;

/**
 * Whether a pointer over the new client's menu itself (not one of X's items) is on the link. X's
 * items are links as wide as the menu inside its padding, so the link's row is too. Everything is
 * measured from the last item, which moves with the menu when that is scrolled.
 */
function onNewRow(nav: HTMLElement, event: MouseEvent): boolean {
  // While More is open, X keeps invisible focus guards (spans) in here, after the items.
  const items = [...nav.children].filter((item) => item.matches('a, button'));
  const boxes = items.map((item) => item.getBoundingClientRect());
  // X leaves out items in a short window: those have no box.
  const last = boxes.filter((box) => box.height > 0).at(-1);
  if (!last) return false;
  const { left, right } = nav.getBoundingClientRect();
  const { paddingLeft, paddingRight } = getComputedStyle(nav);
  return (
    event.clientY >= last.bottom &&
    event.clientY < last.bottom + NEW_ROW &&
    event.clientX >= left + (Number.parseFloat(paddingLeft) || 0) &&
    event.clientX < right - (Number.parseFloat(paddingRight) || 0)
  );
}

/**
 * "Eleven" in X's left menu, after X's own items: the way into the settings. CSS draws it as
 * the menu's ::after (and its icon as ::before; see core.css), so nothing is inserted into X's
 * markup. A pointer on a pseudo-element reports the element it belongs to, and X's own items
 * fill the rest of the menu, so an event whose target is the menu itself, below its last item,
 * is on the link.
 */
export function startMenuLink(toggle: () => void) {
  const onLink = (event: MouseEvent): event is MouseEvent & { target: HTMLElement } => {
    const nav = event.target;
    if (!(nav instanceof HTMLElement)) return false;
    if (!nav.matches(onNewClient() ? newClientMenu.nav : sel.menuNav)) return false;
    // Hidden in the settings (Menu and sidebar).
    if (page.classList.contains('eleven-menu--eleven')) return false;
    // Not drawn on X's new client where Eleven is switched off (x/client.ts).
    if (onNewClient()) return newClientRuns() && onNewRow(nav, event);
    const last = nav.lastElementChild;
    return !!last && event.clientY >= last.getBoundingClientRect().bottom;
  };

  document.addEventListener('click', (event) => {
    if (onLink(event)) toggle();
  });

  // The hover background X gives its own items.
  let hovered: HTMLElement | undefined;
  const hover = (event: MouseEvent) => {
    const nav = onLink(event) ? event.target : undefined;
    if (nav === hovered) return;
    delete hovered?.dataset.elevenHover;
    if (nav) nav.dataset.elevenHover = '';
    hovered = nav;
  };
  document.addEventListener('mouseover', hover);
  // The new client's menu has padding all round, so the pointer can come onto the link from the
  // menu itself, without entering another element.
  document.addEventListener(
    'mousemove',
    (event) => {
      if (onNewClient()) hover(event);
    },
    { passive: true },
  );

  // Learn each item's resting icon when the menu appears and after X redraws it for a new page
  // (and redo the current item, if the settings opened before the menu was there).
  const refresh = () => menuCurrent(settingsOpen);
  const later = () => setTimeout(refresh, 600);
  watch(`${sel.menuNav}, ${newClientMenu.nav}`, () => {
    setTimeout(refresh, 0);
    later();
  });
  receive(events.navigate, later);
  window.addEventListener('popstate', later);
}

/*
 * While the settings are open, "Eleven" is the page you are on, so the item X shows as current
 * (bold label, filled icon) is drawn at rest: regular label, outline icon. X marks its current
 * item with nothing but that look, and only ever renders one of an item's two icons, so the
 * outline has to have been seen before: each item's icon is remembered (on this device) from
 * the times it was not the current one. Until then (a first visit that has never left Home)
 * the item is left as X drew it. The icon is X's own path, read from X's menu and drawn back
 * into it; nothing of X's is bundled.
 */
const ICONS_KEY = 'eleven:menu-icons';
/** Path data and nothing else, since it goes into a stylesheet value. */
const PATH = /^[\dMmLlHhVvCcSsQqTtAaZzEe.,\s-]+$/;
let icons: Record<string, string> | undefined;
let settingsOpen = false;

function knownIcons(): Record<string, string> {
  if (icons) return icons;
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(ICONS_KEY) ?? '{}');
    icons = stored && typeof stored === 'object' ? (stored as Record<string, string>) : {};
  } catch {
    icons = {};
  }
  return icons;
}

const links = () => [...document.querySelectorAll<HTMLAnchorElement>(`${sel.menuNav} a[href]`)];
const pathOf = (link: Element) => link.querySelector('svg path')?.getAttribute('d') ?? '';
/** X's full menu labels each link; its icons-only menu doesn't, and there the page has to say.
 * An unread badge is a [dir] as well (with aria-live), in either menu: not a label. */
const labelOf = (link: Element) => link.querySelector<HTMLElement>('[dir]:not([aria-live])');
const isBold = (label: HTMLElement) => Number(getComputedStyle(label).fontWeight) >= 600;

function learnIcons() {
  const known = knownIcons();
  let changed = false;
  for (const link of links()) {
    const href = link.getAttribute('href') ?? '';
    const label = labelOf(link);
    const resting = label
      ? !isBold(label)
      : location.pathname !== href && !location.pathname.startsWith(`${href}/`);
    const d = pathOf(link);
    if (!resting || !PATH.test(d) || known[href] === d) continue;
    known[href] = d;
    changed = true;
  }
  if (!changed) return;
  try {
    localStorage.setItem(ICONS_KEY, JSON.stringify(known));
  } catch {}
}

/**
 * The new client's type for its menu labels, so the link has the same. Read from one of them: X
 * sets it with a class, and names the size nowhere the link could take it from.
 */
function matchNewLabels() {
  const label = newClientRuns() && document.querySelector(`${newClientMenu.nav} [data-label]`);
  if (!label) return;
  const { fontSize, letterSpacing } = getComputedStyle(label);
  page.style.setProperty('--eleven-menu-size', fontSize);
  page.style.setProperty('--eleven-menu-spacing', letterSpacing);
}

/** Draws X's current menu item at rest while the settings are open, and puts it back after. */
export function menuCurrent(open: boolean) {
  settingsOpen = open;
  // X's new client has both icons of an item in its markup and marks the current one, so CSS
  // does all of it.
  if (onNewClient()) return matchNewLabels();
  // Untagged first: a tagged item's label is no longer bold, and must not be learned as resting.
  for (const link of document.querySelectorAll('[data-eleven-current]')) {
    link.removeAttribute('data-eleven-current');
  }
  page.style.removeProperty('--eleven-menu-icon');
  learnIcons();
  if (!open) return;

  const known = knownIcons();
  const current = links().find((link) => {
    const label = labelOf(link);
    const outline = known[link.getAttribute('href') ?? ''];
    return label ? isBold(label) : !!outline && outline !== pathOf(link);
  });
  const outline = current && known[current.getAttribute('href') ?? ''];
  if (!current || !outline || !PATH.test(outline)) return;
  const image = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path d="${outline}"/></svg>`;
  page.style.setProperty(
    '--eleven-menu-icon',
    `url("data:image/svg+xml,${encodeURIComponent(image)}")`,
  );
  current.setAttribute('data-eleven-current', '');
}
