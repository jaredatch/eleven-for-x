import { defineFeature } from '../../core/feature.ts';
import {
  arrange,
  getMenus,
  identify,
  isCustom,
  type MenuId,
  type RowFacts,
} from '../../core/menus.ts';
import { fitMenu } from '../../x/dropdown.ts';
import { SHARE_ICON, sel } from '../../x/selectors.ts';

const HIDDEN = 'data-eleven-menu-hidden';

/** Which of the two menus a button on a post opens; nothing for any other button. */
function menuOf(button: Element | null | undefined): MenuId | undefined {
  if (!button?.closest('article')) return undefined;
  if (button.matches('[data-testid="caret"]')) return 'post';
  const icon = button.querySelector('path')?.getAttribute('d');
  return icon?.startsWith(SHARE_ICON) ? 'share' : undefined;
}

const facts = (row: Element): RowFacts => ({
  testid: row.getAttribute('data-testid'),
  href: row.getAttribute('href'),
  paths: [...row.querySelectorAll('path')].map((path) => path.getAttribute('d') ?? ''),
  eleven: row.getAttribute('data-eleven-markdown') ?? row.getAttribute('data-eleven-people'),
});

/**
 * Puts an open menu's rows in the reader's order and marks the hidden ones. Writes nothing
 * when the menu is already that way, so it can run again whenever the rows change.
 */
function apply(dropdown: Element, menu: MenuId) {
  const prefs = getMenus()[menu];
  const rows = [...dropdown.children];
  const { order, hidden } = arrange(menu, identify(menu, rows.map(facts)), prefs);
  rows.forEach((row, i) => {
    if (hidden.includes(i) !== row.hasAttribute(HIDDEN)) row.toggleAttribute(HIDDEN);
  });
  // Rows are moved within X's own list and never taken out of it: X's arrow keys walk the list
  // in the order it is in, and X can still find every row it made.
  order.forEach((from, to) => {
    const row = rows[from];
    if (row && dropdown.children[to] !== row)
      dropdown.insertBefore(row, dropdown.children[to] ?? null);
  });
}

export default defineFeature({
  id: 'post-menus',
  name: 'Customize post menus',
  description:
    'Hide rows you never use in a post’s ⋯ and Share menus, and put the ones you do in your own order.',
  default: true,
  keywords: ['menu', 'dropdown', 'more', 'share', 'reorder', 'sort', 'rows', 'mute', 'report'],
  run(ctx) {
    // Which menu opens is known from the button that was pressed.
    let pressed: MenuId | undefined;
    document.addEventListener(
      'click',
      (event) => {
        const button = (event.target as Element | null)?.closest?.(sel.menuButton);
        pressed = menuOf(button);
      },
      { capture: true, signal: ctx.signal },
    );

    // Rows arrive after the menu does (Eleven's Markdown rows), and X may draw its own again.
    // One observer for every menu, which doesn't keep a closed menu alive.
    const opened = new WeakMap<Node, MenuId>();
    const rows = new MutationObserver((mutations) => {
      for (const { target } of mutations) {
        const menu = opened.get(target);
        if (menu) {
          apply(target as Element, menu);
          fitMenu(target as HTMLElement);
        }
      }
    });

    ctx.watch(sel.dropdown, (dropdown) => {
      const menu =
        pressed ??
        menuOf(document.querySelector(`article ${sel.menuButton}[aria-expanded="true"]`));
      pressed = undefined;
      if (!menu || !isCustom(getMenus()[menu])) return;

      apply(dropdown, menu);
      fitMenu(dropdown);
      opened.set(dropdown, menu);
      rows.observe(dropdown, { childList: true });

      // X puts the keyboard on the row it listed first, which may now be elsewhere or hidden.
      const first = () => {
        const row = [...dropdown.children].find((item) => !item.hasAttribute(HIDDEN));
        const active = document.activeElement;
        if (row instanceof HTMLElement && active !== row && dropdown.contains(active)) row.focus();
      };
      first();
      requestAnimationFrame(first);
    });

    return () => {
      rows.disconnect();
      for (const row of document.querySelectorAll(`[${HIDDEN}]`)) row.removeAttribute(HIDDEN);
    };
  },
});
