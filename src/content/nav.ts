import { events, receive } from '../core/bridge.ts';
import { watch } from '../core/dom.ts';
import { sel } from '../x/selectors.ts';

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
    if (!(nav instanceof HTMLElement) || !nav.matches(sel.menuNav)) return false;
    // Not drawn on X's new client, where Eleven is switched off (x/client.ts).
    if (document.documentElement.dataset.elevenClient === 'new') return false;
    // Hidden in the settings (Menu and sidebar).
    if (document.documentElement.classList.contains('eleven-menu--eleven')) return false;
    const last = nav.lastElementChild;
    return !!last && event.clientY >= last.getBoundingClientRect().bottom;
  };

  document.addEventListener('click', (event) => {
    if (onLink(event)) toggle();
  });

  // The hover background X gives its own items.
  let hovered: HTMLElement | undefined;
  document.addEventListener('mouseover', (event) => {
    const nav = onLink(event) ? event.target : undefined;
    if (nav === hovered) return;
    delete hovered?.dataset.elevenHover;
    if (nav) nav.dataset.elevenHover = '';
    hovered = nav;
  });

  // Learn each item's resting icon when the menu appears and after X redraws it for a new page
  // (and redo the current item, if the settings opened before the menu was there).
  const refresh = () => menuCurrent(settingsOpen);
  const later = () => setTimeout(refresh, 600);
  watch(sel.menuNav, () => {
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

/** Draws X's current menu item at rest while the settings are open, and puts it back after. */
export function menuCurrent(open: boolean) {
  settingsOpen = open;
  // X's new client: nothing of its menu is read or tagged.
  if (document.documentElement.dataset.elevenClient === 'new') return;
  const root = document.documentElement;
  // Untagged first: a tagged item's label is no longer bold, and must not be learned as resting.
  for (const link of document.querySelectorAll('[data-eleven-current]')) {
    link.removeAttribute('data-eleven-current');
  }
  root.style.removeProperty('--eleven-menu-icon');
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
  root.style.setProperty(
    '--eleven-menu-icon',
    `url("data:image/svg+xml,${encodeURIComponent(image)}")`,
  );
  current.setAttribute('data-eleven-current', '');
}
