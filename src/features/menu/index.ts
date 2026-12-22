import { setMeasured } from '../../core/classes.ts';
import { defineFeature, type FeatureContext } from '../../core/feature.ts';
import { xPage } from '../../x/page.ts';
import { sel } from '../../x/selectors.ts';

type Watch = Pick<FeatureContext, 'watch'>;

/**
 * The old client's menu floats (position: fixed) over a placeholder that holds its space. CSS lets
 * the menu shrink to its contents; the placeholder has to be told the resulting width.
 */
function followOldMenu(ctx: Watch, setWidth: (width: string) => void) {
  const observer = new ResizeObserver(([entry]) => {
    const width = entry?.borderBoxSize[0]?.inlineSize;
    if (width) setWidth(`${Math.ceil(width)}px`);
  });
  ctx.watch(sel.menuPanel, (panel) => observer.observe(panel));
  return () => observer.disconnect();
}

/**
 * The new client's menu can't shrink to its contents: X sizes the box they are in on its own
 * (`container-type: size`, by which it drops items in a short window). So the widest item is
 * measured, and the menu capped to fit it. The width is remembered for the next page.
 */
function fitNewMenu(ctx: Pick<FeatureContext, 'watch' | 'signal'>) {
  let widest = 0;
  const measure = (nav: HTMLElement) => {
    const side = nav.closest<HTMLElement>(newSidebar);
    if (!side) return;
    // The cap is off while this reads, for the width an item has with room to spare. It is back
    // before anything is painted.
    const { style } = document.documentElement;
    style.setProperty(WIDTH, 'none');
    const { paddingLeft, paddingRight } = getComputedStyle(nav);
    const padding = (Number.parseFloat(paddingLeft) || 0) + (Number.parseFloat(paddingRight) || 0);
    const room = nav.clientWidth - padding;
    for (const row of nav.querySelectorAll<HTMLElement>(':scope > :is(a, button)')) {
      // Items are as wide as the menu once it is open, and square while X shows icons only. In
      // between, it is on its way from one to the other. One that isn't drawn has no width.
      const { offsetWidth: across, offsetHeight: high } = row;
      if (across <= high || across < room) continue;
      const pill = row.firstElementChild?.getBoundingClientRect().width ?? 0;
      // Only ever wider: an item X moves in or out of More shouldn't move the page.
      widest = Math.max(widest, Math.ceil(side.offsetWidth - room + pill));
    }
    style.removeProperty(WIDTH);
    if (widest) setMeasured(WIDTH, `${widest}px`);
  };
  // Its size changes with the window and when X opens or folds it.
  const sizes = new ResizeObserver((entries) => {
    for (const nav of new Set(entries.map(({ target }) => target.closest('nav')))) {
      if (nav) measure(nav);
    }
  });
  const items = new MutationObserver(([change]) => measure(change?.target as HTMLElement));
  ctx.watch(newMenu, (nav) => {
    sizes.observe(nav);
    // The menu stops growing at its cap, while its items go on until it is open.
    if (nav.firstElementChild) sizes.observe(nav.firstElementChild);
    items.observe(nav, { childList: true });
  });
  // Labels take another width once X's font is there, and nothing observed changes size with them.
  document.fonts?.addEventListener(
    'loadingdone',
    () => {
      for (const nav of document.querySelectorAll<HTMLElement>(newMenu)) measure(nav);
    },
    { signal: ctx.signal },
  );
  return () => {
    sizes.disconnect();
    items.disconnect();
    setMeasured(WIDTH);
  };
}

/** The box X gives the new client's menu its width with. */
const newSidebar = '[data-app-frame-nav] > div';
const newMenu = `${newSidebar} nav[aria-label]`;

const WIDTH = '--eleven-menu-width';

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
    if (xPage().client === 'new') return fitNewMenu(ctx);
    const { style } = document.documentElement;
    const stop = followOldMenu(ctx, (width) => style.setProperty(WIDTH, width));
    return () => {
      stop();
      style.removeProperty(WIDTH);
    };
  },
});
