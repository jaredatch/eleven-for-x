import { sel } from './selectors.ts';

/** Sets the height X gave a menu's wrapper to what its rows take, when the two differ. */
function correct(wrapper: HTMLElement) {
  const dropdown = wrapper.querySelector<HTMLElement>(sel.dropdown);
  const set = Number.parseFloat(wrapper.style.height);
  const real = dropdown?.offsetHeight;
  // Zero is where X starts the menu from, and no height at all is the menu at rest.
  if (!set || !real || Math.abs(set - real) < 1) return;
  wrapper.style.setProperty('height', `${real}px`);
}

// One observer for every menu. An observer doesn't keep what it watches alive, so a menu X has
// closed is let go with nothing to undo.
const styled = new MutationObserver((mutations) => {
  for (const { target } of mutations) correct(target as HTMLElement);
});

/**
 * Lets one of X's menus open to the height of the rows Eleven left in it. X measures a menu the
 * moment it makes it, before Eleven can hide or add a row, then opens it with a transition to
 * that height (an inline `height` on the menu's one child) and only afterwards lets it settle,
 * which shows as a jump. Whenever X sets that height, it is corrected to what the rows take
 * before anything is drawn; X clears it itself when the menu has opened.
 */
export function fitMenu(dropdown: HTMLElement) {
  const wrapper = dropdown.closest('[role="menu"]')?.firstElementChild;
  if (!(wrapper instanceof HTMLElement)) return;
  styled.observe(wrapper, { attributes: true, attributeFilter: ['style'] });
  correct(wrapper);
}
