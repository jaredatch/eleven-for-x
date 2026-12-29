/**
 * Drawn previews for settings rows: X's page as grey skeleton bars with only the item in question
 * highlighted, or Eleven's own additions drawn in their real wording and styling. Built directly
 * with SVG DOM nodes (no innerHTML, no image files). Each drawing uses a 300x170 canvas and takes
 * its colors from the settings' CSS variables (view.shadow.css).
 */

export interface Preview {
  caption: string;
  draw(): SVGSVGElement;
}

const NS = 'http://www.w3.org/2000/svg';

type Part = SVGElement | Part[] | false | null | undefined;

function s<K extends keyof SVGElementTagNameMap>(
  tag: K,
  attrs: Record<string, string | number | undefined> = {},
  ...children: (Part | string)[]
): SVGElementTagNameMap[K] {
  const node = document.createElementNS(NS, tag);
  for (const [name, value] of Object.entries(attrs)) {
    if (value !== undefined) node.setAttribute(name, String(value));
  }
  const add = (child: Part | string) => {
    if (!child) return;
    if (Array.isArray(child)) for (const item of child) add(item);
    else node.append(child);
  };
  for (const child of children) add(child);
  return node;
}

const bar = (x: number, y: number, width: number, height = 5, cls = 'b') =>
  s('rect', { x, y, width, height, rx: height / 2, class: cls });
const box = (x: number, y: number, width: number, height: number, rx: number, cls: string) =>
  s('rect', { x, y, width, height, rx, class: cls });
const dot = (cx: number, cy: number, r: number, cls = 'b') =>
  s('circle', { cx, cy, r, class: cls });
const line = (x1: number, y1: number, x2: number, y2: number, cls = 'ln') =>
  s('path', { d: `M${x1} ${y1}L${x2} ${y2}`, class: cls });
const path = (d: string, cls: string) => s('path', { d, class: cls });
const txt = (x: number, y: number, cls: string, label: string, anchor?: string) =>
  s('text', { x, y, class: cls, 'text-anchor': anchor }, label);
const wrap = (...parts: Part[]): SVGSVGElement =>
  s(
    'svg',
    { viewBox: '0 0 300 170', 'aria-hidden': 'true' },
    s('rect', { width: 300, height: 170, class: 'bgf' }),
    ...parts,
  );

/** A small 4-point sparkle outline, used for AI / Grok buttons without drawing any logo. */
const spark = (cx: number, cy: number, r: number, cls = 'ai') =>
  path(
    `M${cx} ${cy - r}Q${cx} ${cy} ${cx + r} ${cy}Q${cx} ${cy} ${cx} ${cy + r}Q${cx} ${cy} ${cx - r} ${cy}Q${cx} ${cy} ${cx} ${cy - r}Z`,
    cls,
  );

/** A chat bubble outline, centered at (cx, cy), with the tail at bottom-left. */
const chatBubble = (cx: number, cy: number, r: number, cls = 'ai') => {
  const step = Number((r * 0.293).toFixed(2));
  return path(
    `M${cx - r} ${cy}a${r} ${r} 0 1 1 ${r * 2} 0a${r} ${r} 0 0 1 -${r} ${r}h-${r}l${step} ${-step}A${r} ${r} 0 0 1 ${cx - r} ${cy}Z`,
    cls,
  );
};

/** A skeleton post in a full-width column: avatar, name, two lines, action buttons, divider. */
const post = (y: number, widths: readonly [number, number] = [200, 150]): Part => [
  dot(30, y + 22, 11),
  bar(50, y + 13, 70),
  bar(50, y + 26, widths[0], 5, 'b2'),
  bar(50, y + 36, widths[1], 5, 'b2'),
  ...[52, 112, 172, 232].map((x) => dot(x, y + 52, 3, 'b2')),
  line(0, y + 62, 300, y + 62),
];

/** The two Home tabs (For you / Following) at the top of a column. */
const homeTabs = (y = 0): Part => [
  bar(63, y + 10, 44),
  bar(193, y + 10, 44),
  bar(63, y + 22, 44, 3),
  line(0, y + 26, 300, y + 26),
];

/** Small outline icons under X's post box: photo, poll, emoji, schedule, place. */
const composerIcons = (y: number, cls: string, positions = [55, 72, 89, 106, 123]): Part => {
  const [p0 = 55, p1 = 72, p2 = 89, p3 = 106, p4 = 123] = positions;
  return [
    box(p0 - 4.5, y - 4, 9, 8, 1.5, cls),
    path(`M${p0 - 3.5} ${y + 2.5}l2.5-2.5 2 2 1.2-1.2 1.6 1.6`, cls),
    path(`M${p1 - 4} ${y - 3}h8M${p1 - 4} ${y}h5M${p1 - 4} ${y + 3}h7`, cls),
    dot(p2, y, 4.5, cls),
    path(`M${p2 - 2} ${y + 1}q2 2 4 0`, cls),
    box(p3 - 4.5, y - 3.5, 9, 8, 1.5, cls),
    path(`M${p3 - 4.5} ${y - 1}h9M${p3 - 2} ${y - 5}v2M${p3 + 2} ${y - 5}v2`, cls),
    path(`M${p4} ${y + 5}c-3-3.2-4-4.6-4-6.3a4 4 0 0 1 8 0c0 1.7-1 3.1-4 6.3z`, cls),
    dot(p4, y - 1.3, 1.2, cls),
  ];
};

type SidebarCard = 'live' | 'news' | 'trends' | 'follow';

const sidebarDetail: Record<SidebarCard, (y: number) => [Part, number]> = {
  live: (y) => {
    const parts: Part[] = [
      txt(172, y + 15, 't', 'Live on X'),
      box(258, y + 6, 26, 12, 6, 'ab2'),
      txt(271, y + 14.5, 'tsm', 'LIVE', 'middle'),
    ];
    for (let i = 0; i < 2; i++) {
      const yi = y + 25 + i * 21;
      parts.push(
        dot(178, yi + 5, 5, 'ab'),
        bar(188, yi + 1, 56, 4.5, 'ab'),
        bar(188, yi + 8, 40, 3.5, 'ab2'),
        bar(258, yi + 3, 24, 5, 'ab2'),
      );
    }
    return [parts, 68];
  },
  news: (y) => {
    const parts: Part[] = [txt(172, y + 15, 't', 'Today’s News')];
    for (let i = 0; i < 2; i++) {
      const yi = y + 24 + i * 24;
      parts.push(
        bar(172, yi, 106, 4.5, 'ab'),
        bar(172, yi + 8, 74, 4.5, 'ab'),
        ...[175, 180, 185].map((x) => dot(x, yi + 18, 3, 'av')),
        bar(192, yi + 16, 56, 3.5, 'ab2'),
      );
    }
    return [parts, 74];
  },
  trends: (y) => {
    const parts: Part[] = [txt(172, y + 15, 't', 'What’s happening')];
    for (let i = 0; i < 2; i++) {
      const yi = y + 24 + i * 25;
      parts.push(
        bar(172, yi, 50, 3.5, 'ab2'),
        bar(172, yi + 7, 78, 5, 'ab'),
        bar(172, yi + 16, 40, 3.5, 'ab2'),
        ...[276, 280, 284].map((x) => dot(x, yi + 2, 1.2, 'ab')),
      );
    }
    return [parts, 76];
  },
  follow: (y) => {
    const parts: Part[] = [txt(172, y + 15, 't', 'Who to follow')];
    for (let i = 0; i < 2; i++) {
      const yi = y + 24 + i * 23;
      parts.push(
        dot(180, yi + 8, 7.5, 'ab'),
        bar(192, yi + 3, 44, 4.5, 'ab'),
        bar(192, yi + 11, 32, 3.5, 'ab2'),
        box(250, yi + 1, 34, 14, 7, 'ink'),
        txt(267, yi + 11, 'tb', 'Follow', 'middle'),
      );
    }
    return [parts, 72];
  },
};

/** X's page in miniature: left menu, Home timeline, right sidebar. */
function miniPage(
  opts: { sidebar?: SidebarCard; highlightMenu?: number; corner?: 'chat' | 'grok' } = {},
): SVGSVGElement {
  const parts: Part[] = [];
  // Left menu.
  for (let i = 0; i < 6; i++) {
    const y = 20 + i * 20;
    if (i === opts.highlightMenu) {
      parts.push(
        box(5, y - 8, 43, 16, 8, 'hl'),
        spark(14, y, 4.2, 'ai'),
        txt(22, y + 3, 'tsm', 'Grok'),
      );
    } else {
      parts.push(dot(14, y, 4), bar(23, y - 2, 18, 4));
    }
  }
  parts.push(bar(8, 140, 36, 11, 'b'));
  // Column dividers and middle Home timeline.
  parts.push(
    line(52, 0, 52, 170),
    line(152, 0, 152, 170),
    bar(67, 9, 20, 4),
    bar(117, 9, 20, 4),
    bar(67, 19, 20, 2),
    line(52, 22, 152, 22),
  );
  for (let i = 0; i < 4; i++) {
    const y = 22 + i * 44;
    parts.push(
      dot(64, y + 14, 6),
      bar(75, y + 8, 34, 4),
      bar(75, y + 18, 68, 4, 'b2'),
      bar(75, y + 27, 48, 4, 'b2'),
      line(52, y + 44, 152, y + 44),
    );
  }
  // Right sidebar, scrolled far enough to bring the card in question into view.
  const order: SidebarCard[] =
    opts.sidebar === 'live' ? ['live', 'news', 'trends'] : ['news', 'trends', 'follow'];
  const off = opts.sidebar === 'trends' ? -8 : opts.sidebar === 'follow' ? -58 : 0;
  parts.push(box(162, 8 + off, 130, 14, 7, 'b2'));
  let y = 30 + off;
  for (const id of order) {
    if (id === opts.sidebar) {
      const [body, h] = sidebarDetail[id](y);
      parts.push(box(162, y, 130, h, 9, 'hl'), body);
      y += h + 6;
    } else {
      parts.push(
        box(162, y, 130, 46, 9, 'cardf'),
        bar(172, y + 9, 46, 5),
        bar(172, y + 21, 96, 4, 'b2'),
        bar(172, y + 31, 70, 4, 'b2'),
      );
      y += 52;
    }
  }
  // Floating corner buttons (bottom right).
  if (opts.corner === 'chat') {
    parts.push(
      box(264, 132, 28, 28, 8, 'bgf'),
      box(264, 132, 28, 28, 8, 'hl'),
      chatBubble(278, 146, 6.5, 'as'),
    );
  } else if (opts.corner === 'grok') {
    parts.push(
      box(266, 106, 24, 24, 7, 'bgf'),
      box(266, 106, 24, 24, 7, 'hl'),
      spark(278, 118, 5.5, 'as'),
      box(266, 136, 24, 24, 7, 'cardbg'),
      chatBubble(278, 148, 5, 'mi'),
    );
  }
  return wrap(parts);
}

/** A small tick, as X draws beside the chosen row of a menu. */
const tick = (cx: number, cy: number) => path(`M${cx - 4} ${cy}l2.8 2.8 5.2-6`, 'as');

/** Home's two tabs, Following selected, with one of them drawn in detail and outlined. */
const homeTabsWith = (target: 'forYou' | 'following', chevron = false): Part => {
  const x = target === 'forYou' ? 75 : 225;
  return [
    box(x - 56, 4, 112, 21, 10.5, 'hl'),
    txt(chevron ? x - 5 : x, 18.2, 't2', target === 'forYou' ? 'For you' : 'Following', 'middle'),
    chevron && path(`M${x + 27} 13l3 3 3-3`, 'as'),
    bar(300 - x - 22, 12, 44),
    bar(203, 27, 44, 3, target === 'following' ? 'acc' : 'b'),
    line(0, 30, 300, 30),
  ];
};

/** One of X's sort menus, open and outlined: its title, then its choices with the first ticked. */
const sortMenu = (x: number, y: number, width: number, title: string, rows: string[]): Part => [
  box(x, y, width, 26 + rows.length * 15, 10, 'bgf'),
  box(x, y, width, 26 + rows.length * 15, 10, 'hl'),
  txt(x + 12, y + 17, 'th', title),
  rows.map((label, i) => [
    txt(x + 12, y + 33 + i * 15, 't3', label),
    i === 0 && tick(x + width - 17, y + 30),
  ]),
];

/** One of a post's menus, open and outlined: an icon and a label on each row. */
const rowMenu = (x: number, y: number, width: number, rows: string[], pitch = 18): Part => [
  box(x, y, width, rows.length * pitch + 12, 10, 'bgf'),
  box(x, y, width, rows.length * pitch + 12, 10, 'hl'),
  rows.map((label, i) => [
    dot(x + 15, y + 15 + i * pitch, 3.4, 'ai'),
    txt(x + 26, y + 18.3 + i * pitch, 't3', label),
  ]),
];

/** The share button under a post: an arrow rising out of a tray. */
const shareIcon = (cx: number, cy: number, cls = 'as') =>
  path(
    `M${cx} ${cy + 2}v-6.5M${cx - 2.8} ${cy - 1.8}l2.8-2.8 2.8 2.8M${cx - 4.5} ${cy + 2.5}v2.5h9v-2.5`,
    cls,
  );

/** A timeline column with one collapsed post line between two normal posts. */
const collapsedLine = (label: string) => () =>
  wrap(
    post(0),
    box(6, 65, 288, 25, 7, 'hl'),
    txt(50, 81.5, 'tx', label),
    line(0, 93, 300, 93),
    post(93, [180, 120]),
    bar(50, 166, 70),
  );

/** A post's page: back arrow, focused post, and the row under its action buttons. */
function postPageControls(highlight: 'sort' | 'quotes'): SVGSVGElement {
  return wrap(
    path('M21 8l-5 5 5 5', 'ms'),
    bar(34, 10, 30, 6),
    dot(28, 42, 11),
    bar(46, 35, 64),
    bar(46, 45, 44, 4, 'b2'),
    bar(16, 62, 250, 7, 'b2'),
    bar(16, 75, 220, 7, 'b2'),
    bar(16, 88, 130, 7, 'b2'),
    bar(16, 103, 90, 4, 'b2'),
    line(12, 113, 288, 113),
    ...[28, 98, 168, 238].map((x) => [dot(x, 123, 3.5, 'b2'), bar(x + 8, 121, 14, 4, 'b2')]),
    line(12, 132, 288, 132),
    highlight === 'sort'
      ? [
          box(10, 135, 74, 21, 10.5, 'hl'),
          txt(20, 149, 't2', 'Relevant'),
          path('M69 144l3 3 3-3', 'as'),
          bar(220, 143, 52),
          path('M276 142l3.5 3.5-3.5 3.5', 'ms'),
        ]
      : [
          bar(16, 143, 44),
          path('M66 144l3 3 3-3', 'ms'),
          box(194, 135, 96, 21, 10.5, 'hl'),
          txt(205, 149, 't2', 'View quotes'),
          path('M276 142l3.5 3.5-3.5 3.5', 'as'),
        ],
    line(0, 160, 300, 160),
    bar(50, 167, 70),
  );
}

/**
 * Row key (`<feature>` or `<feature>.<option>`, matching `view.ts`) -> its preview. A block names
 * its own with `preview` in `pages.ts`, and the mark then sits beside the block's heading.
 * `tests/pages.test.ts` checks that every key names a row or block placed on a settings page.
 */
export const previews: Readonly<Record<string, Preview>> = {
  // --- X's own interface ---
  composer: {
    caption: 'At the top of Home, above the timeline.',
    draw: () =>
      wrap(
        homeTabs(),
        box(6, 31, 288, 56, 9, 'hl'),
        dot(30, 51, 11, 'ab'),
        txt(50, 55, 'tp', 'What’s happening?'),
        composerIcons(75, 'ai'),
        box(240, 67, 42, 16, 8, 'ink half'),
        txt(261, 78, 'tb', 'Post', 'middle'),
        line(0, 92, 300, 92),
        post(92),
        bar(50, 167, 80),
      ),
  },
  'suggestions.timeline': {
    caption: 'In Home and other timelines, between posts.',
    draw: () =>
      wrap(
        post(-24, [195, 140]),
        box(6, 43, 288, 86, 9, 'hl'),
        txt(18, 58, 't', 'Who to follow'),
        ...[66, 94].map((yi) => [
          dot(28, yi + 10, 9, 'ab'),
          bar(44, yi + 4, 68, 5, 'ab'),
          bar(44, yi + 13, 46, 4, 'ab2'),
          box(238, yi + 3, 44, 15, 7.5, 'ink'),
          txt(260, yi + 13, 'tb', 'Follow', 'middle'),
        ]),
        line(0, 134, 300, 134),
        post(134, [185, 125]),
      ),
  },
  'post-page.reply': {
    caption: 'On a post’s page, right below the post.',
    draw: () =>
      wrap(
        path('M21 8l-5 5 5 5', 'ms'),
        bar(34, 10, 30, 6),
        dot(28, 36, 10),
        bar(46, 29, 64),
        bar(46, 39, 44, 4, 'b2'),
        bar(16, 54, 246, 6.5, 'b2'),
        bar(16, 65, 195, 6.5, 'b2'),
        line(12, 77, 288, 77),
        ...[28, 98, 168, 238].map((x) => [dot(x, 86, 3, 'b2'), bar(x + 8, 84, 14, 3.5, 'b2')]),
        line(12, 94, 288, 94),
        bar(16, 100, 38, 4),
        path('M60 101l2.5 2.5 2.5-2.5', 'ms'),
        bar(228, 100, 46, 4),
        path('M278 99.5l2.5 2.5-2.5 2.5', 'ms'),
        line(0, 109, 300, 109),
        box(6, 113, 288, 38, 9, 'hl'),
        dot(28, 132, 10, 'ab'),
        txt(46, 136, 'tp', 'Post your reply'),
        box(240, 124, 44, 16, 8, 'ink half'),
        txt(262, 135, 'tb', 'Reply', 'middle'),
        line(0, 155, 300, 155),
        dot(30, 170, 9),
        bar(50, 164, 68),
      ),
  },
  'post-page.sort': {
    caption: 'On a post’s page, above the replies.',
    draw: () => postPageControls('sort'),
  },
  'post-page.quotes': {
    caption: 'On a post’s page, under the post.',
    draw: () => postPageControls('quotes'),
  },
  'suggestions.discover': {
    caption: 'On a post’s page, below the replies.',
    draw: () =>
      wrap(
        post(-10, [190, 140]),
        box(6, 58, 288, 104, 9, 'hl'),
        txt(18, 74, 't', 'Discover more'),
        line(14, 82, 286, 82),
        dot(30, 102, 10, 'ab'),
        bar(48, 94, 68, 5, 'ab'),
        bar(48, 106, 205, 5, 'ab2'),
        bar(48, 116, 155, 5, 'ab2'),
        ...[50, 108, 166, 224].map((x) => dot(x, 129, 2.8, 'ab2')),
        line(14, 138, 286, 138),
        dot(30, 151, 7.5, 'ab2'),
        bar(48, 147, 76, 4.5, 'ab2'),
      ),
  },
  'suggestions.whoToFollow': {
    caption: 'On Home and most pages, in the right sidebar.',
    draw: () => miniPage({ sidebar: 'follow' }),
  },
  'suggestions.trends': {
    caption: 'On Home and most pages, in the right sidebar.',
    draw: () => miniPage({ sidebar: 'trends' }),
  },
  'suggestions.news': {
    caption: 'On Home and most pages, in the right sidebar.',
    draw: () => miniPage({ sidebar: 'news' }),
  },
  'suggestions.live': {
    caption: 'In the right sidebar, when something is live.',
    draw: () => miniPage({ sidebar: 'live' }),
  },
  'menu.chatDrawer': {
    caption: 'In the bottom-right corner of every page.',
    draw: () => miniPage({ corner: 'chat' }),
  },
  'grok.nav': {
    caption: 'In the left menu and in the bottom-right corner.',
    draw: () => miniPage({ highlightMenu: 3, corner: 'grok' }),
  },
  'grok.posts': {
    caption: 'On posts: the button next to ⋯, and prompt chips underneath.',
    draw: () =>
      wrap(
        dot(30, 28, 11),
        bar(50, 19, 64),
        bar(120, 19, 44, 4.5, 'b2'),
        box(242, 12, 20, 20, 10, 'hl'),
        spark(252, 22, 4.5, 'as'),
        ...[272, 277, 282].map((x) => dot(x, 22, 1.5)),
        bar(50, 35, 212, 5, 'b2'),
        bar(50, 46, 184, 5, 'b2'),
        bar(50, 57, 116, 5, 'b2'),
        box(46, 72, 240, 46, 8, 'hl'),
        box(54, 79, 108, 14, 7, 'bgf'),
        box(54, 79, 108, 14, 7, 'cardf'),
        spark(63, 86, 3.2, 'ai'),
        bar(71, 84, 80, 4, 'ab'),
        box(168, 79, 110, 14, 7, 'bgf'),
        box(168, 79, 110, 14, 7, 'cardf'),
        spark(177, 86, 3.2, 'ai'),
        bar(185, 84, 82, 4, 'ab'),
        box(54, 97, 134, 14, 7, 'bgf'),
        box(54, 97, 134, 14, 7, 'cardf'),
        spark(63, 104, 3.2, 'ai'),
        bar(71, 102, 106, 4, 'ab2'),
        ...[52, 112, 172, 232].map((x) => dot(x, 132, 3, 'b2')),
        line(0, 144, 300, 144),
        post(144, [190, 130]),
      ),
  },
  'grok.cards': {
    caption: 'On the card when you point at someone’s name, and at the top of their profile.',
    draw: () =>
      wrap(
        post(0, [210, 155]),
        post(62, [190, 140]),
        post(124, [180, 120]),
        box(46, 14, 208, 144, 12, 'cardbg'),
        dot(70, 38, 13),
        box(196, 28, 44, 16, 8, 'cardf'),
        bar(205, 34, 26, 4),
        bar(58, 57, 72, 5.5),
        bar(58, 67, 50, 4, 'b2'),
        bar(58, 79, 174, 4.5, 'b2'),
        bar(58, 88, 130, 4.5, 'b2'),
        bar(58, 101, 46, 4, 'b2'),
        bar(114, 101, 52, 4, 'b2'),
        box(58, 116, 184, 28, 14, 'hl'),
        spark(106, 130, 4.5, 'as'),
        txt(156, 133.5, 't2', 'Profile Summary', 'middle'),
      ),
  },
  'grok.compose': {
    caption: 'In the toolbar under the post box.',
    draw: () =>
      wrap(
        homeTabs(),
        dot(30, 51, 11),
        bar(50, 47, 112, 7, 'b2'),
        composerIcons(75, 'mi', [55, 72, 114, 131, 148]),
        box(82, 65, 20, 20, 6, 'hl'),
        spark(92, 75, 4.5, 'as'),
        box(240, 67, 42, 16, 8, 'b2'),
        line(0, 92, 300, 92),
        post(92),
        bar(50, 167, 80),
      ),
  },
  'grok.search': {
    caption: 'At the top of search results, above the posts.',
    draw: () =>
      wrap(
        path('M20 10l-4.5 4.5 4.5 4.5', 'ms'),
        box(32, 6, 232, 18, 9, 'b2'),
        dot(44, 14.5, 3.2, 'mi'),
        path('M46.5 17l2.5 2.5', 'mi'),
        bar(55, 12.5, 78, 4.5),
        ...[274, 279, 284].map((x) => dot(x, 15, 1.4)),
        ...[20, 78, 136, 194, 252].map((x) => bar(x, 33, 32, 4, x === 20 ? 'b' : 'b2')),
        bar(20, 42, 32, 2.5),
        line(0, 45, 300, 45),
        box(8, 51, 284, 58, 9, 'hl'),
        spark(22, 63, 4.2, 'as'),
        txt(32, 66.5, 't', 'Grok'),
        bar(18, 75, 252, 4.5, 'ab'),
        bar(18, 84, 224, 4.5, 'ab2'),
        bar(18, 93, 168, 4.5, 'ab2'),
        line(0, 115, 300, 115),
        post(115, [195, 140]),
      ),
  },
  'post-page.order': {
    caption: 'The same as picking an order in this menu on a post’s page, for every post.',
    draw: () =>
      wrap(
        path('M21 6l-5 5 5 5', 'ms'),
        bar(34, 8, 30, 6),
        dot(28, 32, 9),
        bar(46, 26, 64),
        bar(46, 35, 44, 4, 'b2'),
        bar(16, 47, 246, 6, 'b2'),
        line(12, 58, 288, 58),
        ...[28, 98, 168, 238].map((x) => [dot(x, 65, 3, 'b2'), bar(x + 8, 63, 14, 3.5, 'b2')]),
        line(12, 72, 288, 72),
        box(10, 75, 74, 20, 10, 'hl'),
        txt(20, 88.6, 't2', 'Relevant'),
        path('M69 83.5l3 3 3-3', 'as'),
        bar(220, 83, 52),
        path('M276 82l3.5 3.5-3.5 3.5', 'ms'),
        line(0, 99, 300, 99),
        dot(30, 121, 11),
        bar(50, 112, 70),
        bar(50, 125, 200, 5, 'b2'),
        bar(50, 135, 150, 5, 'b2'),
        ...[172, 232].map((x) => dot(x, 151, 3, 'b2')),
        line(0, 161, 300, 161),
        sortMenu(10, 97, 128, 'Sort replies', ['Relevant', 'Recent', 'Likes']),
      ),
  },
  postMenu: {
    caption: 'The menu that opens from ⋯, at the top right of a post.',
    draw: () =>
      wrap(
        dot(30, 22, 11),
        bar(50, 13, 70),
        bar(50, 26, 60, 5, 'b2'),
        dot(277, 15, 9.5, 'hl'),
        ...[272.5, 277, 281.5].map((x) => dot(x, 15, 1.4, 'acc')),
        line(0, 62, 300, 62),
        post(62, [50, 40]),
        post(124, [50, 40]),
        rowMenu(112, 28, 178, [
          'Not interested in this post',
          'Follow @handle',
          'Add/remove from Lists',
          'Mute @handle',
          'Block @handle',
          'Embed post',
          'Report post',
        ]),
      ),
  },
  shareMenu: {
    caption: 'The menu that opens from the share button, the last one under a post.',
    draw: () =>
      wrap(
        dot(30, 20, 10),
        bar(50, 12, 68),
        bar(50, 24, 205, 5, 'b2'),
        bar(50, 33, 150, 5, 'b2'),
        ...[52, 108, 164, 220].map((x) => dot(x, 49, 3, 'b2')),
        dot(270, 49, 9.5, 'hl'),
        shareIcon(270, 49),
        line(0, 62, 300, 62),
        post(62, [70, 50]),
        post(124, [70, 50]),
        rowMenu(134, 62, 156, [
          'Send via Chat',
          'Copy link',
          'Bookmark to Folder',
          'Copy as Markdown',
          'Save as Markdown',
        ]),
      ),
  },
  'following.open': {
    caption: 'When Home opens, this tab is already selected.',
    draw: () => wrap(homeTabsWith('following'), post(30), post(92, [185, 130]), bar(50, 166, 70)),
  },
  'following.sort': {
    caption: 'The same as picking an order in the Following tab’s menu.',
    draw: () =>
      wrap(
        homeTabsWith('following', true),
        post(30, [90, 70]),
        post(92, [185, 130]),
        bar(50, 166, 70),
        sortMenu(160, 29, 130, 'Sort by', ['Popular', 'Recent']),
      ),
  },
  'following.hideForYou': {
    caption: 'The For you tab at the top of Home. Following stays.',
    draw: () => wrap(homeTabsWith('forYou'), post(30), post(92, [185, 130]), bar(50, 166, 70)),
  },
  'expand.limit': {
    caption:
      'X cuts a long post off with this link. Posts and replies within the limit show in full.',
    draw: () =>
      wrap(
        homeTabs(),
        dot(30, 48, 11),
        bar(50, 39, 70),
        ...[226, 238, 212, 230, 222].map((w, i) => bar(50, 52 + i * 10, w, 5, 'b2')),
        box(44, 100, 74, 19, 9.5, 'hl'),
        txt(53, 113.4, 'tc-acc', 'Show more'),
        ...[52, 112, 172, 232].map((x) => dot(x, 131, 3, 'b2')),
        line(0, 142, 300, 142),
        dot(30, 164, 11),
        bar(50, 155, 70),
        bar(50, 167, 190, 5, 'b2'),
      ),
  },

  // --- Eleven's own additions ---
  'bots.filtered': {
    caption: 'A collapsed post is one line. Click it to see the post.',
    draw: collapsedLine('@handle · flagged as spam · show'),
  },
  words: {
    caption: 'A matching post folds to one line naming what matched. Click it to see the post.',
    draw: collapsedLine('@handle · matches “MRR” · show'),
  },
  'stray-replies.replies': {
    caption: 'In Home, a stray reply and the post it answered fold to one line.',
    draw: collapsedLine('@handle replied to @other · show'),
  },
  reposts: {
    caption: 'In Home and lists, reposts and quote posts fold to one line.',
    draw: collapsedLine('Reposted by @handle · show'),
  },
  people: {
    caption: 'A quieted account’s posts fold to one line. Open ⋯ on a post to set rules.',
    draw: collapsedLine('@handle · quieted · show'),
  },
  'catch-up': {
    caption: 'In Following (Recent order), between new posts and ones you’ve seen.',
    draw: () =>
      wrap(
        post(0, [195, 145]),
        box(0, 62, 300, 30, 0, 'hlf'),
        line(0, 63, 300, 63, 'accln'),
        txt(150, 81, 'tc-acc', 'You’re caught up · last visit 2h ago', 'middle'),
        line(0, 92, 300, 92),
        post(92, [185, 130]),
        bar(50, 166, 70),
      ),
  },
  why: {
    caption: 'In For you, after the timestamp on posts X suggested.',
    draw: () =>
      wrap(
        homeTabs(-3),
        dot(30, 45, 11),
        bar(50, 36, 56, 5),
        bar(112, 36, 54, 4.5, 'b2'),
        dot(178, 38.5, 7, 'hl'),
        txt(178, 41.7, 'tsm', '?', 'middle'),
        box(81, 51, 194, 22, 11, 'tipbg'),
        txt(178, 65, 'ttip', 'Suggested · popular in your interests', 'middle'),
        bar(50, 82, 206, 5, 'b2'),
        bar(50, 93, 178, 5, 'b2'),
        bar(50, 104, 120, 5, 'b2'),
        ...[52, 112, 172, 232].map((x) => dot(x, 120, 3, 'b2')),
        line(0, 132, 300, 132),
        post(132, [190, 130]),
      ),
  },
  'reply-triage.highlight': {
    caption: 'On a post’s page, replies from people you follow or who follow you.',
    draw: () =>
      wrap(
        post(-18, [190, 140]),
        box(0, 44, 300, 64, 0, 'hlf'),
        box(0, 44, 3, 64, 0, 'acc'),
        dot(30, 66, 11, 'ab'),
        bar(50, 57, 74, 5, 'ab'),
        bar(130, 57, 46, 4.5, 'ab2'),
        bar(50, 70, 200, 5, 'ab2'),
        bar(50, 80, 145, 5, 'ab2'),
        ...[52, 112, 172, 232].map((x) => dot(x, 96, 3, 'ab2')),
        line(0, 108, 300, 108),
        post(108, [185, 130]),
      ),
  },
  'hover-card': {
    caption: 'In the card that opens when you point at a name, under the counts.',
    draw: () =>
      wrap(
        post(0, [210, 155]),
        post(62, [190, 140]),
        post(124, [180, 120]),
        box(46, 8, 208, 152, 12, 'cardbg'),
        dot(70, 32, 13),
        box(196, 22, 44, 16, 8, 'cardf'),
        bar(205, 28, 26, 4),
        bar(58, 51, 72, 5.5),
        bar(58, 61, 50, 4, 'b2'),
        bar(58, 73, 174, 4.5, 'b2'),
        bar(58, 82, 130, 4.5, 'b2'),
        bar(58, 95, 46, 4, 'b2'),
        bar(114, 95, 52, 4, 'b2'),
        box(52, 102, 196, 35, 7, 'hl'),
        txt(59, 115.3, 'tx', 'Austin, TX'),
        txt(59, 130.3, 'tx', 'Joined Jun 2007 · 19 years old'),
        ...[62, 69].map((x) => dot(x, 148, 4.5)),
        bar(80, 146, 112, 4, 'b2'),
      ),
  },
  archive: {
    caption: 'Under link cards on posts, across from the site name.',
    draw: () =>
      wrap(
        dot(30, 24, 11),
        bar(50, 15, 68),
        bar(124, 15, 46, 4.5, 'b2'),
        bar(50, 28, 210, 5, 'b2'),
        box(50, 40, 234, 80, 10, 'cardf'),
        box(54, 44, 226, 52, 6, 'b2'),
        bar(60, 105, 165, 5),
        bar(50, 133, 62, 4.5, 'b2'),
        box(194, 125, 90, 20, 10, 'hl'),
        txt(239, 138.5, 't3', 'View Archived ↗', 'middle'),
        ...[52, 112, 172, 232].map((x) => dot(x, 156, 3, 'b2')),
        line(0, 166, 300, 166),
      ),
  },
  markdown: {
    caption: 'In a post’s Share menu. On a post’s own page, two more rows include the replies.',
    draw: () =>
      wrap(
        dot(30, 18, 10),
        bar(50, 10, 68),
        bar(50, 22, 205, 5, 'b2'),
        bar(50, 31, 150, 5, 'b2'),
        ...[52, 108, 164, 220].map((x) => dot(x, 44, 3, 'b2')),
        // Highlighted Share button icon on the post, directly above the open menu.
        path('M264 46v-5M261.5 43.5l2.5-2.5 2.5 2.5M260 47.5h8', 'ai'),
        line(0, 54, 300, 54),
        post(54, [90, 70]),
        post(116, [90, 70]),
        // Open Share menu on the right.
        box(140, 54, 150, 110, 10, 'cardbg'),
        ...[68, 84, 100].map((y, i) => [
          dot(154, y, 3.2, 'b'),
          bar(165, y - 2, [74, 58, 92][i] ?? 70, 4.5, 'b2'),
        ]),
        box(144, 112, 142, 48, 7, 'hl'),
        // Copy icon (overlapping squares, matching features/markdown).
        box(153, 122, 6, 7, 1, 'ai'),
        path('M157 122v-2h-6v7h2', 'ai'),
        txt(166, 128.5, 't3', 'Copy as Markdown'),
        // Save icon (download arrow into tray, matching features/markdown).
        path('M155 142v5.5M152.5 145.5l2.5 2.5 2.5-2.5M151 149.5h8', 'ai'),
        txt(166, 150, 't3', 'Save as Markdown'),
      ),
  },
};
