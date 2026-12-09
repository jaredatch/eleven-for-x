import { flushSettings, getSettings, getStored, updateSettings } from '../../content/engine.ts';
import { h, svg } from '../../core/dom.ts';
import {
  type Answers,
  markSetUp,
  needsReload,
  parts,
  read,
  summary,
  write,
} from '../../core/onboarding.ts';
import { resolve, type StoredSettings } from '../../core/settings.ts';
import { features } from '../../features/index.ts';
import { sel } from '../../x/selectors.ts';
import art from '../settings/previews.shadow.css';
import { previews } from '../settings/previews.ts';
import { applyTheme } from '../theme.ts';
import base from '../ui.shadow.css';
import css from './sheet.shadow.css';

/**
 * The set-up sheet: a few questions on a new install, drawn as X draws its own sheets (the
 * sign-up steps, "Customize your view"), in its own shadow root on <body>. What each answer
 * means for the settings is in core/onboarding.ts; this file asks. Nothing is written until
 * Finish, which writes once; closing before that changes nothing.
 */

type ChoiceKey = 'room' | 'home';
type SwitchKey = 'filters' | 'reposts' | 'strays';

type Step =
  | { kind: 'parts'; title: string; sub: string }
  | {
      kind: 'choice';
      key: ChoiceKey;
      title: string;
      sub: string;
      choices: readonly { value: string; title: string; text: string }[];
    }
  | {
      kind: 'switches';
      title: string;
      sub: string;
      rows: readonly { key: SwitchKey; title: string; text: string }[];
    };

const STEPS: readonly Step[] = [
  {
    kind: 'parts',
    title: 'What do you use on X?',
    sub: 'Selected is what shows now. Tap anything to keep it or hide it.',
  },
  {
    kind: 'choice',
    key: 'room',
    title: 'How much room?',
    sub: 'The width of posts, and what sits beside them.',
    choices: [
      { value: 'standard', title: 'Standard', text: 'X’s widths, as they are.' },
      {
        value: 'wider',
        title: 'Wider posts, slimmer sidebar',
        text: 'More room to read. The sidebar stays, narrower.',
      },
      { value: 'none', title: 'No sidebar', text: 'The widest posts, and a menu of icons only.' },
    ],
  },
  {
    kind: 'choice',
    key: 'home',
    title: 'Where do you read?',
    sub: 'Pick the tab Home opens on. For Following, Eleven selects X’s tab for you each time.',
    choices: [
      { value: 'forYou', title: 'For you', text: 'X’s mix, as it is.' },
      {
        value: 'following',
        title: 'Following',
        text: 'People you follow, in X’s order: popular first.',
      },
      {
        value: 'recent',
        title: 'Following, newest first',
        text: 'People you follow, in time order.',
      },
    ],
  },
  {
    kind: 'switches',
    title: 'How much noise?',
    sub: 'A folded post is one line with “show”. Nothing is removed.',
    rows: [
      {
        key: 'filters',
        title: 'Bots and automated replies',
        text: 'Flagged spam and AI accounts, and replies that look automated.',
      },
      {
        key: 'reposts',
        title: 'Reposts',
        text: 'A repost in Home. Their own posts and quotes stay.',
      },
      {
        key: 'strays',
        title: 'Replies to strangers',
        text: 'Someone you follow replying to someone you don’t.',
      },
    ],
  },
];

/** Things to point a new reader at on the last screen, each with its drawing from the settings. */
interface Tip {
  title: string;
  text: string;
  /** A key of `previews`. */
  preview: string;
  /** Left out when this feature is off (or, for a suggestion to turn one on, already on). */
  feature: string;
  suggests?: true;
}

const TIPS = {
  replies: {
    title: 'Open a busy post',
    text: 'Replies that look automated fold to one line that says why.',
    preview: 'bots.filtered',
    feature: 'reply-triage',
  },
  why: {
    title: 'Find the ? in For you',
    text: 'On posts X suggested, right after the time. Point at it to see why.',
    preview: 'why',
    feature: 'why',
  },
  catchUp: {
    title: 'Turn on Catch-up',
    text: 'It marks where you left off in Following. It’s under Home feed in the settings.',
    preview: 'catch-up',
    feature: 'catch-up',
    suggests: true,
  },
  archive: {
    title: 'Look under a news link',
    text: '“View Archived” opens an archived copy of the page.',
    preview: 'archive',
    feature: 'archive',
  },
  markdown: {
    title: 'Share, then Copy as Markdown',
    text: 'A post, a whole thread or a full article.',
    preview: 'markdown',
    feature: 'markdown',
  },
  age: {
    title: 'Point at someone’s name',
    text: 'The card that opens says how old the account is.',
    preview: 'hover-card',
    feature: 'hover-card',
  },
} satisfies Record<string, Tip>;

/** The three that fit where the reader reads, most telling first. */
function tips(home: Answers['home']): Tip[] {
  const order: Tip[] =
    home === 'forYou'
      ? [TIPS.replies, TIPS.why, TIPS.markdown, TIPS.archive, TIPS.age]
      : home === 'recent'
        ? [TIPS.replies, TIPS.catchUp, TIPS.markdown, TIPS.archive, TIPS.age]
        : [TIPS.replies, TIPS.archive, TIPS.markdown, TIPS.age];
  const settings = getSettings();
  return order
    .filter((tip) => (settings.features[tip.feature]?.on === true) !== (tip.suggests === true))
    .filter((tip) => tip.preview in previews)
    .slice(0, 3);
}

const ISSUES = 'https://github.com/jaredatch/eleven-for-x/issues';

// Eleven's icon (scripts/icons.ts): the pixel "11", in the sheet's own ink so it reads on a
// dark sheet as it does on a light one.
const MARK =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" class="mark" role="img" aria-label="Eleven"><rect width="16" height="16" rx="3.5"/><path d="M4 3h2v9h1v1H2v-1h2V6H2V5h1V4h1zM11 3h2v9h1v1H9v-1h2V6H9V5h1V4h1z"/></svg>';
const icon = (d: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${d}"/></svg>`;
const CLOSE = icon('M5 5l14 14M19 5 5 19');
const BACK = icon('M20 12H5m6-7-7 7 7 7');
const CHECK = icon('m5 12 5 5 9-10');

// The sketch: X's page in a few bars, redrawn by CSS as the answers change (sheet.shadow.css).
// Menu rows are [the part a row stands for, or none; the width of its label].
const MENU: readonly (readonly [string | undefined, number])[] = [
  [undefined, 30],
  ['explore', 36],
  [undefined, 46],
  ['chat', 24],
  ['grok', 26],
  [undefined, 42],
  ['premium', 38],
  ['money', 30],
  ['creatorStudio', 50],
  ['articles', 34],
  ['calls', 26],
  ['history', 34],
  [undefined, 32],
];
const POSTS = ['', 'bot', 'repost', '', 'stray', 'bot', ''] as const;
const CARDS = ['news', 'trends', 'whoToFollow', 'live'] as const;

function sketch(): HTMLElement {
  const bars = (n: number) => Array.from({ length: n }, () => h('i'));
  return h(
    'div',
    { class: 'sk', 'aria-hidden': 'true' },
    h(
      'div',
      { class: 'skm' },
      ...MENU.map(([part, width]) => {
        const label = h('s');
        label.style.width = `${width}px`;
        return h('div', { class: 'r', 'data-part': part }, h('u'), label);
      }),
    ),
    h(
      'div',
      { class: 'skf' },
      h('div', { class: 'skt' }, h('b', { class: 'fy' }), h('b', { class: 'fo' })),
      ...POSTS.map((kind) =>
        h(
          'div',
          { class: `p ${kind}` },
          h('span', { class: 'a' }),
          h(
            'div',
            { class: 't' },
            ...bars(3),
            h('div', { class: 'm' }, ...Array.from({ length: 4 }, () => h('span', {}, h('i')))),
          ),
          h('span', { class: 'g', 'data-part': 'grok' }),
          h('div', { class: 'f' }, ...bars(2)),
        ),
      ),
    ),
    h(
      'div',
      { class: 'sks' },
      h('em'),
      ...CARDS.map((part) => h('div', { class: 'c', 'data-part': part }, ...bars(2))),
    ),
  );
}

interface Options {
  /** The first run on a new install: closing it counts as having seen it. */
  first?: boolean;
  /** Opens the settings, on the page for `focus` when there is one. */
  openSettings(focus?: string): void;
}

let host: HTMLElement | undefined;
let controller: AbortController | undefined;

export function closeSetup() {
  controller?.abort();
  host?.remove();
  host = undefined;
  controller = undefined;
}

export function openSetup(options: Options) {
  closeSetup();
  controller = new AbortController();
  const { signal } = controller;

  const before = read(getSettings());
  const draft: Answers = { ...before, shown: { ...before.shown } };
  let step = 0;
  /** After Finish: the settings as they were, for Undo. */
  let undo: StoredSettings | undefined;
  let undone = false;
  let reload = false;
  let tip = 0;

  const current = h('div', { id: 'eleven-setup-host' });
  host = current;
  const root = current.attachShadow({ mode: 'open' });
  const style = h('style');
  style.textContent = base + art + css;

  const nav = h('button', { type: 'button', class: 'round' });
  const count = h('span', { class: 'count' });
  const title = h('h1', { id: 'title', tabindex: -1 });
  const sub = h('p', { class: 'sub' });
  const drawing = sketch();
  const content = h('div', { class: 'content' });
  const body = h('div', { class: 'body' }, title, sub, drawing, content);
  const footer = h('footer');
  const scrim = h('div', { class: 'scrim' });
  const ring = h('div', { class: 'ring', hidden: true });
  const sheet = h(
    'div',
    { class: 'sheet', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'title' },
    h('header', {}, nav, svg(MARK), count),
    body,
    footer,
  );
  // Focusable, so a click on the scrim keeps the focus (and the keys) in here.
  const wrap = h('div', { class: 'wrap ui', tabindex: -1 }, scrim, ring, sheet);

  const finished = () => step === STEPS.length;

  const close = () => {
    if (options.first) markSetUp().catch(() => {});
    closeSetup();
  };

  const paintSketch = () => {
    drawing.dataset.step = String(step);
    drawing.dataset.room = draft.room ?? 'standard';
    drawing.dataset.home = draft.home;
    for (const key of ['filters', 'reposts', 'strays'] as const) {
      drawing.dataset[key] = draft[key] ? 'on' : 'off';
    }
    for (const el of drawing.querySelectorAll<HTMLElement>('[data-part]')) {
      el.toggleAttribute('data-off', draft.shown[el.dataset.part ?? ''] !== true);
    }
  };

  // One group of chips per place: what shows is pressed.
  const partsStep = () =>
    (['menu', 'sidebar'] as const).flatMap((group) => [
      h('p', { class: 'group' }, group === 'menu' ? 'Left menu' : 'Right sidebar'),
      h(
        'div',
        {
          class: 'chips',
          role: 'group',
          'aria-label': group === 'menu' ? 'Left menu' : 'Right sidebar',
        },
        ...parts
          .filter((part) => part.group === group)
          .map((part) => {
            const chip = h(
              'button',
              {
                type: 'button',
                class: 'chip',
                'data-key': part.id,
                'aria-pressed': String(draft.shown[part.id] === true),
                onclick: () => {
                  draft.shown[part.id] = !draft.shown[part.id];
                  chip.setAttribute('aria-pressed', String(draft.shown[part.id]));
                  paintSketch();
                },
              },
              part.label,
            );
            return chip;
          }),
      ),
    ]);

  const choiceStep = (s: Extract<Step, { kind: 'choice' }>) => {
    const pick = (value: string) => {
      if (s.key === 'room') draft.room = value as Answers['room'];
      else draft.home = value as Answers['home'];
      for (const button of buttons) {
        const checked = button.dataset.key === value;
        button.setAttribute('aria-checked', String(checked));
        button.tabIndex = checked ? 0 : -1;
      }
      paintSketch();
    };
    const buttons = s.choices.map((choice) =>
      h(
        'button',
        {
          type: 'button',
          class: 'opt',
          role: 'radio',
          'data-key': choice.value,
          'aria-checked': String(draft[s.key] === choice.value),
          onclick: () => pick(choice.value),
        },
        h('span', { class: 'words' }, h('b', {}, choice.title), h('span', {}, choice.text)),
        h('span', { class: 'radio' }, svg(CHECK)),
      ),
    );
    // One stop for Tab, arrows within, as a radio group has. With nothing chosen (a layout set
    // by hand) the first option takes the stop.
    const chosen = buttons.findIndex((button) => button.getAttribute('aria-checked') === 'true');
    buttons.forEach((button, i) => {
      button.tabIndex = i === Math.max(chosen, 0) ? 0 : -1;
    });
    const group = h(
      'div',
      { class: 'opts', role: 'radiogroup', 'aria-labelledby': 'title' },
      ...buttons,
    );
    group.addEventListener('keydown', (event) => {
      const move = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[event.key];
      if (!move) return;
      event.preventDefault();
      const at = buttons.indexOf(root.activeElement as HTMLButtonElement);
      const next = buttons[(Math.max(at, 0) + move + buttons.length) % buttons.length];
      next?.focus();
      if (next?.dataset.key) pick(next.dataset.key);
    });
    const custom =
      s.key === 'room' && before.room === undefined
        ? h(
            'p',
            { class: 'fine' },
            'Your layout is one you set yourself. Pick one to replace it, or go on.',
          )
        : undefined;
    return [group, custom];
  };

  const switchStep = (s: Extract<Step, { kind: 'switches' }>) => [
    h(
      'div',
      { class: 'opts' },
      ...s.rows.map((row) => {
        const button = h(
          'button',
          {
            type: 'button',
            class: 'opt',
            role: 'switch',
            'data-key': row.key,
            'aria-checked': String(draft[row.key]),
            onclick: () => {
              draft[row.key] = !draft[row.key];
              button.setAttribute('aria-checked', String(draft[row.key]));
              paintSketch();
            },
          },
          h('span', { class: 'words' }, h('b', {}, row.title), h('span', {}, row.text)),
          h('span', { class: 'switch' }),
        );
        return button;
      }),
    ),
  ];

  const lastScreen = () => {
    const changed = undone ? [] : summary(before, draft);
    const list = tips(draft.home);
    const shown = list[Math.min(tip, list.length - 1)];
    const panel = h('div', { class: 'pv art' });
    const show = (index: number) => {
      const entry = list[index] && previews[list[index].preview];
      if (!entry) return;
      tip = index;
      panel.replaceChildren(entry.draw());
      panel.title = entry.caption;
      rows.forEach((row, i) => {
        row.setAttribute('aria-pressed', String(i === index));
      });
    };
    const rows = list.map((item, i) =>
      h(
        'button',
        {
          type: 'button',
          class: 'try',
          'data-key': `try${i}`,
          'aria-pressed': 'false',
          onclick: () => show(i),
          onpointerenter: () => show(i),
          onfocus: () => show(i),
        },
        h('span', { class: 'words' }, h('b', {}, item.title), h('span', {}, item.text)),
        h('span', { class: 'hint' }, '?'),
      ),
    );
    if (shown) show(list.indexOf(shown));
    return [
      h(
        'div',
        { class: 'receipt' },
        ...(changed.length
          ? changed.map((words) => h('span', {}, words))
          : [h('p', {}, undone ? 'Undone. Your settings are as they were.' : 'Nothing changed.')]),
      ),
      ...(list.length ? [panel, h('p', { class: 'group tries' }, 'Things to try'), ...rows] : []),
    ];
  };

  const finish = () => {
    const stored = getStored();
    const settings = getSettings();
    const next = write(stored, settings, before, draft, features);
    undo = stored;
    reload = needsReload(settings, resolve(next, features));
    if (next !== stored) updateSettings(() => next);
    if (options.first) markSetUp().catch(() => {});
  };

  const link = (label: string, key: string, onclick: () => void) =>
    h('button', { type: 'button', class: 'link', 'data-key': key, onclick }, label);

  const render = (focus?: 'title') => {
    const s = STEPS[step];
    const closes = step === 0 || !s;
    nav.replaceChildren(svg(closes ? CLOSE : BACK));
    nav.setAttribute('aria-label', closes ? 'Close' : 'Back');
    count.textContent = s ? `${step + 1} of ${STEPS.length}` : '';
    title.textContent = s ? s.title : 'You’re set';
    sub.textContent = s ? s.sub : 'Change any of it later: Eleven in X’s menu, or g then x.';
    drawing.hidden = !s;
    paintSketch();

    if (!s) content.replaceChildren(...lastScreen());
    else if (s.kind === 'parts') content.replaceChildren(...partsStep());
    else if (s.kind === 'choice') {
      content.replaceChildren(...choiceStep(s).filter((el) => el !== undefined));
    } else content.replaceChildren(...switchStep(s));

    if (s) {
      const last = step === STEPS.length - 1;
      const next = h(
        'button',
        {
          type: 'button',
          class: 'primary',
          'data-key': 'next',
          onclick: () => {
            if (last) finish();
            step += 1;
            render('title');
          },
        },
        last ? 'Finish' : 'Next',
      );
      const note = h(
        'p',
        { class: 'note' },
        options.first
          ? 'Eleven is already on. Close this and nothing changes.'
          : 'Close this and nothing changes.',
      );
      footer.replaceChildren(...(step === 0 ? [next, note] : [next]));
    } else {
      const settingsLink = link('Open settings', 'settings', () => {
        const focus = draft.home === 'recent' ? 'catch-up' : undefined;
        close();
        options.openSettings(focus);
      });
      const feedback = h(
        'a',
        { class: 'link', href: ISSUES, target: '_blank', rel: 'noopener noreferrer' },
        'Feedback on GitHub',
      );
      footer.replaceChildren(
        h(
          'button',
          {
            type: 'button',
            class: 'primary',
            'data-key': 'done',
            onclick: () => {
              if (!reload) return close();
              if (options.first) markSetUp().catch(() => {});
              flushSettings().finally(() => location.reload());
            },
          },
          reload ? 'Reload X to apply' : 'Done',
        ),
        h(
          'p',
          { class: 'note' },
          undo &&
            !undone &&
            summary(before, draft).length > 0 &&
            link('Undo', 'undo', () => {
              const was = undo;
              if (was) updateSettings(() => was);
              undone = true;
              reload = false;
              render();
              root.querySelector<HTMLElement>('[data-key="done"]')?.focus();
            }),
          undo && !undone && summary(before, draft).length > 0 && ' · ',
          settingsLink,
          ' · ',
          feedback,
        ),
      );
    }

    body.scrollTop = 0;
    placeRing();
    if (focus) title.focus();
  };

  nav.addEventListener('click', () => {
    if (step === 0 || finished()) return close();
    step -= 1;
    render('title');
  });

  // On the last screen the Eleven link in X's menu shows through the scrim, with a ring around
  // it: where all of this lives from now on. The link is the menu's ::after (core.css), so its
  // box is worked out from the menu's: below the last item, as wide and tall as the pseudo
  // element computes, and centred when X centres the menu's items (its icons-only menu).
  const linkBox = (): DOMRect | undefined => {
    const html = document.documentElement;
    if (html.dataset.elevenClient === 'new' || html.classList.contains('eleven-menu--eleven'))
      return;
    const menu = document.querySelector<HTMLElement>(sel.menuNav);
    const last = menu?.lastElementChild;
    if (!menu || !last) return;
    const pseudo = getComputedStyle(menu, '::after');
    const width = Number.parseFloat(pseudo.width);
    const height = Number.parseFloat(pseudo.height);
    const margin = Number.parseFloat(pseudo.marginTop) || 0;
    if (!(width > 0) || !(height > 0)) return;
    const box = menu.getBoundingClientRect();
    const centred = getComputedStyle(menu).alignItems === 'center';
    const left = centred ? box.left + (box.width - width) / 2 : box.left;
    const top = last.getBoundingClientRect().bottom + margin;
    if (top < 0 || top + height > innerHeight || left < 0) return;
    return new DOMRect(left, top, width, height);
  };

  let placed = '';
  function placeRing() {
    const box = finished() ? linkBox() : undefined;
    const sheetBox = sheet.getBoundingClientRect();
    // Not when the sheet covers it (a narrow window).
    const clear = box && (box.right + 8 < sheetBox.left || box.left - 8 > sheetBox.right);
    const key =
      box && clear
        ? `${box.x} ${box.y} ${box.width} ${box.height} ${innerWidth} ${innerHeight}`
        : '';
    if (key === placed) return;
    placed = key;
    ring.hidden = !box || !clear;
    if (!box || !clear) {
      scrim.style.clipPath = '';
      return;
    }
    const pad = 2;
    const x = box.left - pad;
    const y = box.top - pad;
    const w = box.width + pad * 2;
    const hgt = box.height + pad * 2;
    const r = hgt / 2;
    Object.assign(ring.style, {
      left: `${x}px`,
      top: `${y}px`,
      width: `${w}px`,
      height: `${hgt}px`,
    });
    // The whole window, minus a pill around the link.
    scrim.style.clipPath = `path(evenodd, "M0 0H${innerWidth}V${innerHeight}H0Z M${x + r} ${y}H${x + w - r}A${r} ${r} 0 0 1 ${x + w - r} ${y + hgt}H${x + r}A${r} ${r} 0 0 1 ${x + r} ${y}Z")`;
  }
  window.addEventListener('resize', placeRing, { signal });
  // Finish and Undo can move X's menu (a wider column, an icons-only menu), and it settles a
  // moment after the settings are written, with nothing to hear when it has: look again a few
  // times a second while the last screen is up.
  const following = setInterval(() => {
    if (finished()) placeRing();
  }, 200);
  signal.addEventListener('abort', () => clearInterval(following));

  // X's theme is inline styles on <body>: follow it when it paints late or changes.
  applyTheme(wrap);
  const themeObserver = new MutationObserver(() => applyTheme(wrap));
  themeObserver.observe(document.body, { attributes: true, attributeFilter: ['style'] });
  signal.addEventListener('abort', () => themeObserver.disconnect());

  // Keys pressed in here must not reach X's one-key shortcuts ("n" opens the composer, which
  // would open unseen under the sheet). Tab stays inside the sheet.
  for (const type of ['keydown', 'keypress', 'keyup'] as const) {
    current.addEventListener(type, (event) => {
      event.stopPropagation();
      if (type !== 'keydown') return;
      if (event.key === 'Escape') return close();
      if (event.key !== 'Tab') return;
      const stops = [...sheet.querySelectorAll<HTMLElement>('button, a[href]')].filter(
        (el) => el.tabIndex >= 0 && el.offsetParent !== null,
      );
      const first = stops[0];
      const last = stops[stops.length - 1];
      const at = root.activeElement;
      if (!first || !last) return;
      if (event.shiftKey ? at === first || !sheet.contains(at) || at === title : at === last) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus();
      }
    });
  }
  document.addEventListener(
    'keydown',
    (event) => {
      if (event.key === 'Escape') close();
    },
    { signal },
  );
  // X's page is still under the sheet: a wheel that has nothing left to scroll here stops, where
  // it would otherwise scroll the feed unseen (and have X load more).
  wrap.addEventListener(
    'wheel',
    (event) => {
      const inside = event.composedPath().includes(body);
      const room =
        inside &&
        (event.deltaY < 0
          ? body.scrollTop > 0
          : body.scrollTop + body.clientHeight < body.scrollHeight - 1);
      if (!room) event.preventDefault();
    },
    { passive: false },
  );

  root.append(style, wrap);
  document.body.append(current);
  render('title');
}
