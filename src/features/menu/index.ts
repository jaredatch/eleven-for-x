import { defineFeature, type FeatureContext } from '../../core/feature.ts';
import { xPage } from '../../x/page.ts';
import { sel } from '../../x/selectors.ts';

type Watch = Pick<FeatureContext, 'watch'>;

/**
 * The old client's menu floats (position: fixed) over a placeholder that holds its space. CSS lets
 * the menu shrink to its contents; the placeholder has to be told the resulting width.
 */
function followOldMenu(ctx: Watch, setWidth: (px: number) => void) {
  const observer = new ResizeObserver(([entry]) => {
    const width = entry?.borderBoxSize[0]?.inlineSize;
    if (width) setWidth(width);
  });
  ctx.watch(sel.menuPanel, (panel) => observer.observe(panel));
  return () => observer.disconnect();
}

/**
 * The new client's menu can't shrink to its contents: X sizes the box they are in on its own
 * (`container-type: size`, by which it drops items in a short window). So the widest item is
 * measured, label and all, and the menu capped to fit it.
 */
function fitNewMenu(ctx: Watch, setWidth: (px: number) => void) {
  let widest = 0;
  const measure = (nav: Element) => {
    const side = nav.closest<HTMLElement>(newSidebar);
    if (!side) return;
    for (const row of nav.querySelectorAll<HTMLElement>(':scope > :is(a, button)')) {
      const pill = row.firstElementChild as HTMLElement | null;
      // Not drawn, or X is showing icons only.
      if (!pill || !row.offsetWidth || row.offsetWidth <= row.offsetHeight) continue;
      // A label that doesn't fit is cut short: count what is missing.
      const cut = [...pill.querySelectorAll('span')].map((el) => el.scrollWidth - el.clientWidth);
      const around = side.offsetWidth - row.offsetWidth;
      // Only ever wider: a label turning bold on its own page shouldn't move the page each time.
      widest = Math.max(widest, around + pill.offsetWidth + Math.max(0, ...cut));
    }
    if (widest) setWidth(widest);
  };
  // Its size changes with the window. X marks the current item, whose label is bold.
  const sizes = new ResizeObserver((entries) => {
    for (const { target } of entries) measure(target);
  });
  const items = new MutationObserver((changes) => {
    for (const nav of new Set(changes.map(({ target }) => (target as Element).closest('nav')))) {
      if (nav) measure(nav);
    }
  });
  ctx.watch(`${newSidebar} nav[aria-label]`, (nav) => {
    sizes.observe(nav);
    items.observe(nav, { subtree: true, childList: true, attributeFilter: ['aria-current'] });
  });
  return () => {
    sizes.disconnect();
    items.disconnect();
  };
}

/** The box X gives the new client's menu its width with. */
const newSidebar = '[data-app-frame-nav] > div';

export default defineFeature({
  id: 'menu',
  name: 'Left menu',
  description: 'Menu items you never use, and how wide the menu is.',
  default: 'options',
  newClient: true,
  keywords: [
    'navigation',
    'sidebar',
    'explore',
    'chat',
    'messages',
    'calls',
    'premium',
    'money',
    'creator studio',
    'articles',
    'width',
    'narrow',
    'icons',
    'collapse',
  ],
  options: {
    explore: { type: 'toggle', default: true, label: 'Explore' },
    chat: { type: 'toggle', default: false, label: 'Chat' },
    calls: { type: 'toggle', default: true, label: 'Calls' },
    premium: { type: 'toggle', default: true, label: 'Premium' },
    money: { type: 'toggle', default: true, label: 'Money' },
    creatorStudio: { type: 'toggle', default: true, label: 'Creator Studio' },
    articles: { type: 'toggle', default: true, label: 'Articles' },
    history: { type: 'toggle', default: false, label: 'History' },
    chatDrawer: {
      type: 'toggle',
      default: false,
      label: 'Floating chat button',
      description: 'The chat bubble in the corner of the page.',
    },
    // Eleven's own link, drawn after X's items (content/nav.ts); on = hidden, like the rest.
    eleven: {
      type: 'toggle',
      default: false,
      label: 'Eleven',
      description: 'The link to these settings. The toolbar button and g then x still open them.',
    },
    column: {
      type: 'choice',
      default: 'condensed',
      label: 'Menu width',
      description: 'Condensed fits the column to its items. Icons hides the labels.',
      neutral: 'default',
      choices: [
        { value: 'default', label: 'Default' },
        { value: 'condensed', label: 'Condensed' },
        { value: 'icons', label: 'Icons' },
      ],
    },
  },
  run(ctx) {
    if (ctx.options.column !== 'condensed') return;
    const root = document.documentElement;
    const setWidth = (px: number) =>
      root.style.setProperty('--eleven-menu-width', `${Math.ceil(px)}px`);
    const stop =
      xPage().client === 'new' ? fitNewMenu(ctx, setWidth) : followOldMenu(ctx, setWidth);
    return () => {
      stop();
      root.style.removeProperty('--eleven-menu-width');
    };
  },
});
