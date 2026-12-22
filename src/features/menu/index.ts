import { defineFeature } from '../../core/feature.ts';
import { sel } from '../../x/selectors.ts';

export default defineFeature({
  id: 'menu',
  name: 'Left menu',
  description: 'Menu items you never use, and how wide the menu is.',
  default: 'options',
  // All hiding options work on X's new client; column width does not (X folds its own menu with
  // --x-sidebar-expanded).
  newClient: [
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
  ],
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
    // The menu floats (position: fixed) over a placeholder that holds its space. CSS lets the
    // menu shrink to its contents; the placeholder has to be told the resulting width.
    const root = document.documentElement;
    const observer = new ResizeObserver(([entry]) => {
      const width = entry?.borderBoxSize[0]?.inlineSize;
      if (width) root.style.setProperty('--eleven-menu-width', `${Math.ceil(width)}px`);
    });
    ctx.watch(sel.menuPanel, (panel) => observer.observe(panel));
    return () => {
      observer.disconnect();
      root.style.removeProperty('--eleven-menu-width');
    };
  },
});
