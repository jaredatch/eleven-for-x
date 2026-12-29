import type { OptionValue } from '../../core/feature.ts';
import { type Menus, menuIds } from '../../core/menus.ts';
import type { Settings } from '../../core/settings.ts';

/**
 * Where every setting sits in the settings view: pages, their blocks, and the rows in them.
 * Features own what a setting is and how it reads (`src/features/<id>/index.ts`); this file
 * only places them, so a feature's options can sit on different pages (the right sidebar's
 * modules next to the switch for the whole sidebar). `tests/pages.test.ts` checks that every
 * feature and option is placed exactly once.
 *
 * The control follows from what a row points at:
 *   a feature alone             its switch (an eye with `eye`)
 *   a feature option            toggle: switch (an eye with `eye`); choice: pills up to three
 *                               choices, a menu from four; range: slider
 *   a feature option with `off` the feature's switch and that choice as one control
 */
export interface Row {
  feature: string;
  option?: string;
  /** With `option`: adds this choice, which switches the feature off. */
  off?: string;
  /** A "shown or hidden" row: the eye. On a toggle, a show/hide choice, or a feature. */
  eye?: true;
  /** Acts on what X loads next, not on posts already on the page. */
  next?: true;
  /** Rows that only matter while this one is on (or, under an eye, shown), nested under it. */
  children?: Item[];
}

/** Several choice options with the same choices, as one table with a row that sets them all. */
export interface Table {
  table: string;
  options: readonly string[];
  all: string;
}

export type CustomId =
  | 'followingSetup'
  | 'review'
  | 'words'
  | 'people'
  | 'services'
  | 'postMenu'
  | 'shareMenu'
  | 'master'
  | 'shortcut'
  | 'backup'
  | 'reset'
  | 'report';

/** Something the view draws itself. `label` and `keywords` are what search finds it by. */
export interface Custom {
  custom: CustomId;
  label: string;
  keywords?: string;
}

export type Item = Row | Table | Custom;

export interface Block {
  title?: string;
  description?: string;
  /** A key of `previews`: the block's heading gets the preview mark its rows would. */
  preview?: string;
  /** A "Show all" link for the block's eye rows; `both` also offers "Hide all". */
  bulk?: 'show' | 'both';
  items: Item[];
  link?: { text: string; to: string };
  note?: string;
}

export interface StatusContext {
  /** How many per-person rules there are. */
  rules: number;
  /** The reader's arrangement of the post menus. */
  menus: Menus;
  /** How many active word filters there are. */
  words?: number;
  version: string;
}

export interface Page {
  id: string;
  /** The heading it sits under in the list of pages. */
  group: string;
  title: string;
  intro: string;
  /** The line under the title in the list: what this page is doing right now. */
  status(settings: Settings, context: StatusContext): string;
  blocks: Block[];
}

const eye = (feature: string, option?: string): Row => ({ feature, option, eye: true });
const row = (feature: string, option?: string): Row => ({ feature, option });

const GROK = ['nav', 'posts', 'cards', 'compose', 'search'];
const MENU = [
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
];
const SIDEBAR = ['whoToFollow', 'trends', 'news', 'live'];
const COUNTS = ['replies', 'reposts', 'likes', 'bookmarks', 'views', 'followers'];
const TRIAGE = ['unverified', 'fast', 'ratio', 'bot'];

const on = (s: Settings, id: string) => s.features[id]?.on === true;
const value = (s: Settings, id: string, key: string): OptionValue | undefined =>
  s.features[id]?.options[key];
const count = (s: Settings, id: string, keys: readonly string[]) =>
  keys.filter((key) => value(s, id, key) === true).length;
const join = (parts: (string | false | undefined)[], empty: string) =>
  parts.filter(Boolean).join(' · ') || empty;

export const pages: readonly Page[] = [
  {
    id: 'menu',
    group: 'Interface',
    title: 'Menu and sidebar',
    intro: 'X’s left menu and right sidebar.',
    status: (s) => {
      const sidebar =
        value(s, 'layout', 'sidebar') === 'hide'
          ? 1
          : count(s, 'suggestions', SIDEBAR) + count(s, 'layout', ['footer']);
      const n = count(s, 'menu', MENU) + sidebar;
      const column = value(s, 'menu', 'column');
      const narrow =
        value(s, 'layout', 'sidebar') !== 'hide' &&
        value(s, 'layout', 'sidebarWidth') === 'condensed';
      return join(
        [
          n ? `${n} hidden` : 'Nothing hidden',
          // One phrase when both are condensed: the line has room for about forty characters.
          column === 'condensed' && (narrow ? 'condensed menu and sidebar' : 'condensed menu'),
          column === 'icons' && 'icons-only menu',
          narrow && column !== 'condensed' && 'condensed sidebar',
        ],
        '',
      );
    },
    blocks: [
      { title: 'Left menu', bulk: 'show', items: MENU.map((key) => eye('menu', key)) },
      { items: [row('menu', 'column')] },
      {
        title: 'Right sidebar',
        bulk: 'show',
        items: [
          {
            ...eye('layout', 'sidebar'),
            children: [...SIDEBAR.map((key) => eye('suggestions', key)), eye('layout', 'footer')],
          },
        ],
      },
      { items: [row('layout', 'sidebarWidth')] },
    ],
  },
  {
    id: 'pages',
    group: 'Interface',
    title: 'Posts and counts',
    intro: 'Extras in timelines and on post pages, and the counts under posts.',
    status: (s) => {
      const n =
        (on(s, 'composer') ? 1 : 0) +
        count(s, 'suggestions', ['timeline', 'discover']) +
        count(s, 'post-page', ['reply', 'sort', 'quotes']);
      const counts = new Set(COUNTS.map((key) => value(s, 'metrics', key)));
      const [only] = counts;
      return join(
        [
          n ? `${n} hidden` : 'Nothing hidden',
          counts.size > 1 && 'some counts changed',
          counts.size === 1 && only === 'hover' && 'counts on hover',
          counts.size === 1 && only === 'hide' && 'counts hidden',
        ],
        '',
      );
    },
    blocks: [
      { title: 'Home and timelines', items: [eye('composer'), eye('suggestions', 'timeline')] },
      {
        title: 'Post pages',
        items: [
          eye('post-page', 'reply'),
          eye('post-page', 'sort'),
          eye('post-page', 'quotes'),
          eye('suggestions', 'discover'),
        ],
      },
      { items: [{ feature: 'post-page', option: 'order', next: true }] },
      {
        title: 'Counts',
        description:
          'Buttons keep working; only the numbers go. X took views out of timelines: Show puts them back.',
        items: [{ table: 'metrics', options: COUNTS, all: 'All counts' }],
      },
    ],
  },
  {
    id: 'post-menus',
    group: 'Interface',
    title: 'Post menus',
    intro:
      'The ⋯ and Share menus on a post: hide the rows you never use, and put the rest in your order.',
    status: (s, { menus }) => {
      if (!on(s, 'post-menus')) return 'Off';
      const n = menuIds.reduce((sum, id) => sum + (menus[id]?.hidden?.length ?? 0), 0);
      const moved = menuIds.some((id) => menus[id]?.order);
      return join([n > 0 && `${n} hidden`, moved && 'reordered'], 'X’s own menus');
    },
    blocks: [
      { items: [row('post-menus')] },
      {
        title: 'More menu',
        preview: 'postMenu',
        description:
          'The ⋯ on a post. Click a row to hide or show it; drag its handle to move it. A row only appears where X offers it.',
        items: [
          {
            custom: 'postMenu',
            label: 'More menu',
            keywords: '⋯ mute block report lists embed rules person',
          },
        ],
        link: {
          text: 'Rules for one person are in People',
          to: 'people',
        },
      },
      {
        title: 'Share menu',
        preview: 'shareMenu',
        description: 'Rows Eleven doesn’t know stay where X puts them.',
        items: [
          {
            custom: 'shareMenu',
            label: 'Share menu',
            keywords: 'chat copy link bookmark markdown replies',
          },
        ],
        link: {
          text: 'Clean copy link and Copy as Markdown are in Links and sharing',
          to: 'sharing',
        },
      },
    ],
  },
  {
    id: 'grok',
    group: 'Interface',
    title: 'Grok',
    intro: 'Hide Grok everywhere, or only where it gets in your way.',
    status: (s) => {
      const n = count(s, 'grok', GROK);
      if (n === GROK.length) return 'Hidden everywhere';
      return n ? `Hidden in ${n} of ${GROK.length} places` : 'Shown';
    },
    blocks: [{ bulk: 'both', items: GROK.map((key) => eye('grok', key)) }],
  },
  {
    id: 'home',
    group: 'Feed',
    title: 'Home feed',
    intro: 'Which tab Home opens on, picking up where you left off, and why a post is in For you.',
    status: (s) =>
      join(
        [
          value(s, 'following', 'open') === true ? 'Following first' : 'X’s own tab',
          value(s, 'following', 'sort') === 'recent' && 'Recent order',
          on(s, 'catch-up') && 'Catch-up on',
        ],
        '',
      ),
    blocks: [
      {
        items: [
          {
            custom: 'followingSetup',
            label: 'Catch up with people you follow',
            keywords: 'following recent chronological newest first catch-up setup',
          },
        ],
      },
      {
        title: 'Following',
        items: [
          row('following', 'open'),
          { feature: 'following', option: 'sort', next: true },
          row('following', 'hideForYou'),
          {
            feature: 'catch-up',
            children: [row('catch-up', 'dimSeen')],
          },
        ],
      },
      { title: 'For you', items: [row('why')] },
    ],
  },
  {
    id: 'filters',
    group: 'Feed',
    title: 'Filters',
    intro: 'Posts Eleven marks, folds to one line or removes, and a list of what it caught.',
    status: (s, { words }) => {
      const triage =
        count(s, 'reply-triage', TRIAGE) +
        (value(s, 'reply-triage', 'newAccounts') === 'off' ? 0 : 1);
      const filters = [
        on(s, 'bots') && 'Bots',
        on(s, 'words') && (words ?? 0) > 0 && 'words',
        on(s, 'stray-replies') && 'replies to strangers',
        on(s, 'reposts') && value(s, 'reposts', 'reposts') !== 'show' && 'reposts',
        on(s, 'reposts') && value(s, 'reposts', 'quotes') !== 'show' && 'quotes',
        on(s, 'reply-triage') && triage > 0 && 'reply triage',
      ].filter(Boolean);
      // The line under a page's title is one line: past three names it would be cut short.
      if (filters.length > 3) return `${filters.length} filters on`;
      return filters.join(', ') || 'Nothing filtered';
    },
    blocks: [
      { items: [{ custom: 'review', label: 'Review filtered posts', keywords: 'restore log' }] },
      {
        title: 'Everywhere',
        items: [
          {
            feature: 'bots',
            option: 'filtered',
            off: 'Off',
            children: [row('bots', 'strictness')],
          },
        ],
      },
      {
        title: 'Home, lists and replies',
        items: [
          {
            feature: 'words',
            children: [
              row('words', 'filtered'),
              {
                custom: 'words',
                label: 'Words and phrases',
                keywords: 'mute filter regex phrase',
              },
            ],
          },
        ],
      },
      {
        title: 'Home and lists',
        items: [
          { feature: 'stray-replies', option: 'replies', off: 'Off' },
          {
            feature: 'reposts',
            children: [row('reposts', 'reposts'), row('reposts', 'quotes')],
          },
        ],
        link: { text: 'Rules for single accounts are in People', to: 'people' },
      },
      {
        title: 'Replies under a post',
        items: [
          {
            feature: 'reply-triage',
            children: [
              row('reply-triage', 'highlight'),
              row('reply-triage', 'followView'),
              row('reply-triage', 'unverified'),
              row('reply-triage', 'newAccounts'),
              row('reply-triage', 'fast'),
              row('reply-triage', 'ratio'),
              row('reply-triage', 'bot'),
              row('reply-triage', 'filtered'),
            ],
          },
        ],
        note: 'Label leaves the post with a note. Collapse leaves one line with a “show” link. Hide removes the post. Collapse and Hide pace X’s loading: after a few automatic loads, more posts wait for a “Show more” button.',
      },
    ],
  },
  {
    id: 'reading',
    group: 'Read and share',
    title: 'Reading',
    intro: 'Room to read, real dates, and who you’re reading.',
    status: (s) => {
      const width = value(s, 'layout', 'width');
      return join(
        [
          typeof width === 'number' && width > 600 && `${width}px wide`,
          on(s, 'timestamps') && 'full timestamps',
          on(s, 'video-speed') && `${value(s, 'video-speed', 'speed')}× video`,
        ],
        'X’s layout',
      );
    },
    blocks: [
      {
        title: 'Layout',
        items: [row('layout', 'width'), row('layout', 'media')],
        link: { text: 'Condense or hide the right sidebar for more room', to: 'menu' },
      },
      {
        title: 'Posts',
        items: [
          { feature: 'expand', option: 'limit', off: 'Off', next: true },
          row('timestamps'),
          row('article-date'),
          row('hover-card'),
          { feature: 'video-speed', option: 'speed', off: 'Normal' },
        ],
      },
    ],
  },
  {
    id: 'sharing',
    group: 'Read and share',
    title: 'Links and sharing',
    intro: 'Better links out of X, and saved copies of links in it.',
    status: (s) => {
      const ids = ['clean-links', 'markdown', 'archive'];
      return `${ids.filter((id) => on(s, id)).length} of ${ids.length} on`;
    },
    blocks: [
      {
        title: 'Copy and save',
        items: [row('clean-links'), { feature: 'markdown', next: true }],
        link: { text: 'Hide or reorder the Share menu’s rows in Post menus', to: 'post-menus' },
      },
      {
        title: 'Link cards',
        items: [
          {
            feature: 'archive',
            children: [
              row('archive', 'sites'),
              { custom: 'services', label: 'Services', keywords: 'archive.ph archive.org' },
            ],
          },
        ],
      },
    ],
  },
  {
    id: 'people',
    group: 'Manage',
    title: 'People',
    intro: 'Rules for single accounts, whatever your filters say.',
    status: (s, { rules }) => {
      if (!on(s, 'people') && !on(s, 'reposts')) return 'Off';
      return rules ? `${rules} ${rules === 1 ? 'rule' : 'rules'}` : 'No rules yet';
    },
    blocks: [
      { items: [row('people')] },
      {
        title: 'Accounts',
        description:
          'To add someone, open ⋯ on one of their posts and choose “Rules for @handle”, or click “Reposts from @…” on a repost. Kept on this device.',
        items: [
          {
            custom: 'people',
            label: 'Rules by account',
            keywords: 'posts reposts quotes quiet mute',
          },
        ],
        link: { text: 'Reposts and quotes are in Filters', to: 'filters' },
      },
    ],
  },
  {
    id: 'eleven',
    group: 'Manage',
    title: 'Eleven',
    intro: 'Backup, shortcuts and the off switch.',
    status: (s, { version }) => `${s.enabled ? 'On' : 'Off'} · version ${version}`,
    blocks: [
      {
        items: [
          { custom: 'master', label: 'Eleven', keywords: 'off disable pause' },
          { custom: 'shortcut', label: 'Open settings', keywords: 'shortcut keyboard' },
        ],
      },
      {
        title: 'Backup',
        items: [
          { custom: 'backup', label: 'Settings file', keywords: 'export import sync' },
          { custom: 'reset', label: 'Reset everything', keywords: 'defaults' },
        ],
      },
      {
        items: [
          {
            custom: 'report',
            label: 'Report a problem',
            keywords: 'bug issue github feedback broken',
          },
        ],
      },
    ],
  },
];

/** Every row and table in `items`, with nested rows after their parent. */
export function flatten(items: readonly Item[]): Item[] {
  return items.flatMap((item) =>
    'children' in item && item.children ? [item, ...flatten(item.children)] : [item],
  );
}
