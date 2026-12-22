import {
  flushSettings,
  getClient,
  getSettings,
  getStored,
  onSettings,
  updateSettings,
} from '../../content/engine.ts';
import { menuCurrent, newClientMenu } from '../../content/nav.ts';
import {
  defaultServices,
  getServices,
  onServicesChanged,
  updateServices,
} from '../../core/archives.ts';
import { filtered, restore } from '../../core/collapse.ts';
import { h, svg, watch } from '../../core/dom.ts';
import type { Feature, OptionValue } from '../../core/feature.ts';
import { getMenus, onMenusChanged, updateMenus } from '../../core/menus.ts';
import { getPeople, onPeopleChanged, updatePeople } from '../../core/people.ts';
import { detectBrowser, reportUrl } from '../../core/report.ts';
import {
  exportSettings,
  parseImport,
  type StoredSettings,
  withEnabled,
  withFeatureOn,
  withOption,
} from '../../core/settings.ts';
import { loadStats } from '../../core/stats.ts';
import { followingOrder, getTweet } from '../../core/tweets.ts';
import { features } from '../../features/index.ts';
import { runsOn, UNSUPPORTED } from '../../x/client.ts';
import { sel } from '../../x/selectors.ts';
import { segmented } from '../controls.ts';
import { applyTheme, onThemeChange } from '../theme.ts';
import base from '../ui.shadow.css';
import { archiveServices } from './archives.ts';
import { menuEditor } from './menus.ts';
import { type Block, flatten, type Item, type Page, pages, type Row, type Table } from './pages.ts';
import { repostRules } from './people.ts';
import { previews } from './previews.ts';
import {
  itemWorks,
  NOT_HERE,
  noneWork,
  outOfReach,
  shownSettings,
  shownState,
  works,
} from './support.ts';
import css from './view.shadow.css';

/**
 * Eleven's settings: a view over X's content, to the right of X's menu, laid out like X's own
 * settings (a list of pages, and the open page beside it). It lives in its own shadow root on
 * <body>, so X never navigates and the feed underneath stays where it was. What goes on each
 * page is in pages.ts; this file draws it.
 */

interface View {
  root: ShadowRoot;
  signal: AbortSignal;
  query: string;
  /** The filtered posts list is open (Filters page). */
  review: boolean;
  resetArmed: boolean;
  welcome: boolean;
  /** A feature whose rows flash once, when a deep link opened the view on it. */
  flash?: string;
  /** Each filter's running count (a feature's `note`), fetched once per opening. */
  notes: Map<string, string>;
  /** Posts filtered all time, for the Filters page. */
  total: number;
  previewMark(key: string, label: string): HTMLButtonElement | undefined;
  render(): void;
}

type Change = (stored: StoredSettings) => StoredSettings;
type Choice = { value: string; label: string };

const OFF = '';
const EYE =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M2.5 12s3.5-6.5 9.5-6.5 9.5 6.5 9.5 6.5-3.5 6.5-9.5 6.5S2.5 12 2.5 12z"/><circle cx="12" cy="12" r="3"/></svg>';
const EYE_OFF = EYE.replace('</svg>', '<path d="M4.5 4.5l15 15"/></svg>');
// Our own drawing, to the measure of X's chevron: a 2-unit line with square ends and a sharp tip.
const CHEVRON =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M8.25 4.25 16 12l-7.75 7.75"/></svg>';

/** The column that holds X's menu, on either client. */
const MENU_COLUMN = `${sel.banner}, ${newClientMenu.column}`;

const byId = new Map(features.map((feature) => [feature.id, feature]));
const noState = { on: false, options: {} as Record<string, OptionValue> };

let host: HTMLElement | undefined;
let controller: AbortController | undefined;
let view: View | undefined;
/** A slider is being dragged: its page isn't rebuilt under the pointer. */
let draggingRange = false;
/** Kept between openings, so the view reopens where it was left. */
let pageId = pages[0]?.id ?? '';
/** A change was made that only reaches posts X loads from now on. */
let pending = false;

function isOpen() {
  // On X's new client a view thrown out of the page is on its way back (see openSettings).
  return Boolean(host && (host.isConnected || getClient() === 'new'));
}

function closeSettings() {
  controller?.abort();
  host?.remove();
  host = undefined;
  controller = undefined;
  view = undefined;
  delete document.documentElement.dataset.elevenSettings;
  menuCurrent(false);
}

export function toggleSettings() {
  if (isOpen()) closeSettings();
  else openSettings();
}

function featureOf(id: string): Feature {
  const feature = byId.get(id);
  if (!feature) throw new Error(`Eleven: no feature "${id}"`);
  return feature;
}

/** A feature as it is on this page (support.ts). Edits go to what is stored, never to this. */
const stateOf = (id: string) => shownState(featureOf(id), getSettings().features[id] ?? noState);

/** An item that doesn't work on this client: quiet, and nothing in it can be used. */
function disable(el: HTMLElement) {
  el.classList.remove('dim');
  el.classList.add('na');
  for (const control of el.querySelectorAll<HTMLButtonElement>('button:not(.q), input, select')) {
    control.disabled = true;
  }
}

const notHere = () => h('div', { class: 'desc' }, NOT_HERE);

/** A row that is the feature's own switch, alone or joined with one of its choices. */
const isSwitch = (row: Row) => !row.option || row.off !== undefined;

function wording(item: Item): {
  label: string;
  description?: string;
  links?: Record<string, string>;
} {
  if ('custom' in item) return { label: item.label };
  if ('table' in item) return { label: item.all };
  const feature = featureOf(item.feature);
  const option = item.option && !isSwitch(item) ? feature.options?.[item.option] : undefined;
  return option
    ? { label: option.label, description: option.description, links: option.links }
    : { label: feature.name, description: feature.description };
}

function finds(page: Page, block: Block, item: Item, query: string) {
  const { label, description } = wording(item);
  const words = [label, description, block.title, page.title];
  if ('custom' in item) words.push(item.keywords);
  else {
    const feature = featureOf('table' in item ? item.table : item.feature);
    words.push(feature.name, ...(feature.keywords ?? []));
    if ('table' in item) words.push(...item.options.map((key) => feature.options?.[key]?.label));
  }
  return words.some((text) => text?.toLowerCase().includes(query));
}

/** Applies changes as one edit. A row marked `next` only reaches what X loads from now on. */
function commit(row: Row | undefined, ...changes: Change[]) {
  if (row?.next) pending = true;
  updateSettings((stored) => changes.reduce((next, change) => change(next), stored));
}

const setOn =
  (feature: Feature, on: boolean): Change =>
  (stored) =>
    withFeatureOn(stored, feature, on);
const setOption =
  (feature: Feature, key: string, value: OptionValue): Change =>
  (stored) =>
    withOption(stored, feature, key, value);

/** An eye row: a feature that hides something, a toggle that does, or a show/hide choice. */
function isHidden(row: Row): boolean {
  const state = stateOf(row.feature);
  if (!row.option) return state.on;
  const value = state.options[row.option];
  return value === true || value === 'hide';
}

function setHidden(row: Row, hidden: boolean): Change {
  const feature = featureOf(row.feature);
  if (!row.option) return setOn(feature, hidden);
  const toggle = feature.options?.[row.option]?.type === 'toggle';
  return setOption(feature, row.option, toggle ? hidden : hidden ? 'hide' : 'show');
}

/** Whether rows nested under `row` currently matter. */
const isActive = (row: Row) => (row.eye ? !isHidden(row) : stateOf(row.feature).on);

function switchControl(key: string, label: string, checked: boolean, pick: (on: boolean) => void) {
  const input = h('input', {
    type: 'checkbox',
    role: 'switch',
    'aria-label': label,
    'data-key': key,
    onchange: () => pick(input.checked),
  });
  input.checked = checked;
  return h('label', { class: 'switch' }, input, h('span'));
}

/** Up to three choices sit side by side; more than that go in a menu. */
function choiceControl(
  key: string,
  label: string,
  choices: readonly Choice[],
  value: string,
  neutral: string | undefined,
  pick: (value: string) => void,
): HTMLElement {
  if (choices.length <= 3) {
    const control = segmented(choices, label, pick, neutral);
    control.set(value);
    for (const [i, button] of control.buttons.entries()) {
      button.dataset.key = `${key}|${choices[i]?.value}`;
    }
    return control.el;
  }
  const select = h(
    'select',
    {
      class: value === neutral ? 'select' : 'select act',
      'aria-label': label,
      'data-key': key,
      onchange: () => pick(select.value),
    },
    ...choices.map((choice) => h('option', { value: choice.value }, choice.label)),
  );
  select.value = value;
  return select;
}

/** Catch-up only means something in Recent order, which is another setting (or X's own menu). */
function warning(row: Row): HTMLElement | undefined {
  if (row.feature !== 'catch-up' || row.option || !stateOf('catch-up').on) return undefined;
  const recent = followingOrder() === 'recent' || stateOf('following').options.sort === 'recent';
  if (recent) return undefined;
  const fix = h(
    'button',
    {
      type: 'button',
      class: 'link',
      'data-key': 'catch-up|recent',
      onclick: () => {
        const feature = featureOf('following');
        pending = true;
        commit(undefined, setOption(feature, 'sort', 'recent'));
      },
    },
    'Use Recent',
  );
  const canFix = works(featureOf('following'), 'sort');
  return h('div', { class: 'warn' }, 'Works when Following is in Recent order. ', canFix && fix);
}

/** A description with its linked phrases (an option's `links`) as links that open in a new tab. */
function linked(text: string, links: Record<string, string> = {}): (string | HTMLElement)[] {
  const phrases = Object.keys(links).filter((phrase) => text.includes(phrase));
  const first = phrases.sort((a, b) => text.indexOf(a) - text.indexOf(b))[0];
  if (!first) return [text];
  const at = text.indexOf(first);
  const link = h('a', { href: links[first], target: '_blank', rel: 'noopener noreferrer' }, first);
  // Each phrase is linked once, where it first appears.
  const { [first]: _, ...rest } = links;
  return [text.slice(0, at), link, ...linked(text.slice(at + first.length), rest)];
}

function rowText(v: View, item: Row, key: string, told: boolean) {
  const { label, description, links } = wording(item);
  const here = itemWorks(item);
  const note = here && isSwitch(item) ? v.notes.get(item.feature) : undefined;
  return h(
    'div',
    { class: 'text' },
    h('div', { class: 'lbl' }, label, v.previewMark(key, label)),
    description && h('div', { class: 'desc' }, ...linked(description, links)),
    note && h('div', { class: 'note' }, note),
    warning(item),
    !here && !told && notHere(),
  );
}

/** `told`: a heading above already says that none of this works on X's new client. */
function renderRow(
  v: View,
  row: Row,
  nested: boolean,
  parentOff: boolean,
  told: boolean,
): HTMLElement[] {
  const feature = featureOf(row.feature);
  const state = stateOf(row.feature);
  const option = row.option ? feature.options?.[row.option] : undefined;
  const key = row.option ? `${row.feature}.${row.option}` : row.feature;
  const { label } = wording(row);
  const here = itemWorks(row);
  // An option of a feature that is switched off stays visible, and can be set up, but is dimmed.
  const off = parentOff || (!isSwitch(row) && feature.default !== 'options' && !state.on);
  const classes = ['row', nested && 'sub', off && 'dim', v.flash === row.feature && 'flash']
    .filter(Boolean)
    .join(' ');
  const nestedTold = told || (!here && noneWork(row.children ?? []));
  const children = (row.children ?? []).flatMap((child) =>
    renderItem(v, child, true, parentOff || !isActive(row), nestedTold),
  );

  if (row.eye) {
    const hidden = isHidden(row);
    // The whole row toggles via a full-row sibling button (`eye-hit`) rather than wrapping the row
    // in a <button>, so a preview `?` button inside the label is never nested in another button.
    const el = h(
      'div',
      { class: `${classes} eye` },
      h('button', {
        type: 'button',
        class: 'eye-hit',
        'aria-pressed': String(hidden),
        'aria-label': `Hide ${label}`,
        'data-key': key,
        onclick: () => commit(row, setHidden(row, !hidden)),
      }),
      rowText(v, row, key, told),
      h(
        'span',
        { class: 'vis', 'aria-hidden': 'true' },
        hidden && h('span', {}, 'Hidden'),
        svg(hidden ? EYE_OFF : EYE),
      ),
    );
    if (!here) disable(el);
    return [el, ...children];
  }

  let control: HTMLElement;
  if (row.off !== undefined && option?.type === 'choice') {
    // The feature's switch and its one choice, as a single control.
    const choices = [{ value: OFF, label: row.off }, ...option.choices];
    const value = state.on ? String(state.options[row.option ?? '']) : OFF;
    control = choiceControl(key, label, choices, value, OFF, (picked) =>
      picked === OFF
        ? commit(row, setOn(feature, false))
        : commit(row, setOn(feature, true), setOption(feature, row.option ?? '', picked)),
    );
  } else if (!option) {
    control = switchControl(key, label, state.on, (on) => commit(row, setOn(feature, on)));
  } else if (option.type === 'toggle') {
    control = switchControl(key, label, state.options[row.option ?? ''] === true, (on) =>
      commit(row, setOption(feature, row.option ?? '', on)),
    );
  } else if (option.type === 'choice') {
    const value = String(state.options[row.option ?? '']);
    // Out of use, no choice takes the accent, not even where none stands for X's own way.
    const neutral = here ? option.neutral : value;
    control = choiceControl(key, label, option.choices, value, neutral, (picked) =>
      commit(row, setOption(feature, row.option ?? '', picked)),
    );
  } else {
    const text = (value: number) =>
      `${value}${option.unit ?? ''}${value === option.neutral ? ' · X’s own' : ''}`;
    const output = h('output', {}, text(Number(state.options[row.option ?? ''])));
    // How far along the slider is, 0 to 1: the filled part of its line (view.shadow.css).
    const fill = () => {
      const along = (Number(input.value) - option.min) / (option.max - option.min || 1);
      input.style.setProperty('--fill', String(along));
    };
    const input = h('input', {
      type: 'range',
      'aria-label': label,
      'data-key': key,
      min: option.min,
      max: option.max,
      step: option.step,
      oninput: () => {
        fill();
        output.textContent = text(Number(input.value));
        commit(row, setOption(feature, row.option ?? '', Number(input.value)));
      },
      // While it is dragged only the list of pages follows; the rest catches up on release.
      // A drag is a held pointer, not focus: a click doesn't focus a slider in every browser.
      onpointerdown: () => {
        draggingRange = true;
        const done = () => {
          draggingRange = false;
        };
        window.addEventListener('pointerup', done, { once: true, capture: true });
        window.addEventListener('pointercancel', done, { once: true, capture: true });
      },
      onchange: () => {
        draggingRange = false;
        v.render();
      },
    });
    input.value = String(state.options[row.option ?? '']);
    fill();
    control = h('div', { class: 'range' }, input, output);
  }
  const el = h('div', { class: classes }, rowText(v, row, key, told), control);
  if (!here) disable(el);
  return [el, ...children];
}

/** Several options with the same choices: one line each, one column per choice. */
function renderTable(table: Table, told: boolean): HTMLElement {
  const feature = featureOf(table.table);
  const state = stateOf(table.table);
  const options = table.options.flatMap((key) => {
    const option = feature.options?.[key];
    return option?.type === 'choice' ? [{ key, option }] : [];
  });
  const choices = options[0]?.option.choices ?? [];
  // The first line sets all the others, so it leaves out what doesn't work here.
  const here = options.filter(({ key }) => works(feature, key));
  const all = here.length ? here : options;
  const values = new Set(all.map(({ key }) => state.options[key]));
  const line = (
    label: string,
    name: string,
    value: OptionValue | undefined,
    pick: (value: string) => void,
    extra: { all?: boolean; hint?: string; icon?: string; off?: boolean } = {},
  ) => [
    h(
      'span',
      { class: `tl${extra.all ? ' all' : ''}${extra.off ? ' na' : ''}` },
      extra.icon && h('span', { class: 'icon' }, svg(extra.icon)),
      label,
      extra.hint && h('small', {}, extra.hint),
    ),
    ...choices.map((choice) => {
      const input = h('input', {
        type: 'radio',
        name: `eleven-${name}`,
        'aria-label': `${label}: ${choice.label}`,
        'data-key': `${name}|${choice.value}`,
        disabled: extra.off,
        onchange: () => pick(choice.value),
      });
      input.checked = choice.value === value;
      return h('label', { class: extra.off ? 'tc na' : 'tc' }, input);
    }),
  ];
  return h(
    'div',
    {
      class: 'table',
      role: 'group',
      'aria-label': feature.name,
      style: `--columns: ${choices.length}`,
    },
    h('span'),
    ...choices.map((choice) => h('span', { class: 'th' }, choice.label)),
    ...line(
      table.all,
      `${table.table}-all`,
      values.size === 1 ? [...values][0] : undefined,
      (picked) => commit(undefined, ...here.map(({ key }) => setOption(feature, key, picked))),
      { all: true, off: !here.length, hint: here.length || told ? undefined : NOT_HERE },
    ),
    ...options.flatMap(({ key, option }) =>
      line(
        option.label,
        `${table.table}.${key}`,
        state.options[key],
        (picked) => commit(undefined, setOption(feature, key, picked)),
        {
          hint: here.length && !works(feature, key) ? NOT_HERE : option.description,
          icon: option.icon,
          off: !works(feature, key),
        },
      ),
    ),
  );
}

/** What the filters collapsed or hid since the page loaded, each with its reason and a way back. */
function reviewCard(v: View): HTMLElement {
  const entries = filtered();
  const n = entries.length;
  const shown = () => h('span', { class: 'muted' }, 'Shown');
  const rows = v.review
    ? [...entries].reverse().map((entry) => {
        const action: HTMLElement = entry.shown
          ? shown()
          : h(
              'button',
              {
                type: 'button',
                class: 'link',
                onclick: () => {
                  restore(entry.id);
                  action.replaceWith(shown());
                },
              },
              'Restore',
            );
        const text = getTweet(entry.id)?.text;
        return h(
          'div',
          { class: 'filtered' },
          h('div', { class: 'text' }, h('b', {}, entry.label), text && h('p', {}, text)),
          action,
        );
      })
    : [];
  const all = v.total ? ` ${v.total.toLocaleString('en-US')} in all, on this device.` : '';
  return h(
    'div',
    { class: 'card' },
    h(
      'div',
      { class: 'text' },
      h('b', {}, `${n} ${n === 1 ? 'post' : 'posts'} filtered on this page`),
      h('small', {}, `Collapsed or hidden since it loaded.${all}`),
    ),
    n > 0 &&
      h(
        'button',
        {
          type: 'button',
          class: 'pill',
          'data-key': 'review',
          onclick: () => {
            v.review = !v.review;
            v.render();
          },
        },
        v.review ? 'Close' : 'Review',
      ),
    ...rows,
  );
}

function simpleRow(label: string, description: string, ...controls: HTMLElement[]) {
  return h(
    'div',
    { class: 'row' },
    h(
      'div',
      { class: 'text' },
      h('div', { class: 'lbl' }, label),
      h('div', { class: 'desc' }, description),
    ),
    ...controls,
  );
}

function backupRow(): HTMLElement {
  const version = chrome.runtime.getManifest().version;
  const file = h('input', { type: 'file', accept: 'application/json,.json', hidden: true });
  file.addEventListener('change', async () => {
    const picked = file.files?.[0];
    if (!picked) return;
    try {
      const imported = parseImport(await picked.text(), features);
      updateSettings(() => imported.settings);
      updatePeople(() => imported.people);
      updateServices(() => imported.archives);
      updateMenus(() => imported.menus);
    } catch (error) {
      alert(error instanceof Error ? error.message : String(error));
    }
    file.value = '';
  });
  const save = () => {
    const exported = {
      settings: getStored(),
      people: getPeople(),
      archives: getServices(),
      menus: getMenus(),
    };
    const blob = new Blob([exportSettings(exported, version)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    h('a', { href: url, download: `eleven-settings-${version}.json` }).click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  return simpleRow(
    'Settings file',
    'Settings sync with your browser account. Rules for people, archive services and post menus stay on this device; the file carries them all.',
    h('button', { type: 'button', class: 'pill', 'data-key': 'export', onclick: save }, 'Export'),
    h(
      'button',
      { type: 'button', class: 'pill', 'data-key': 'import', onclick: () => file.click() },
      'Import',
    ),
    file,
  );
}

function problemUrl() {
  return reportUrl({
    version: chrome.runtime.getManifest().version,
    client: getClient(),
    browser: detectBrowser(navigator.userAgent),
  });
}

function problemLink(className = 'link', key?: string, text = 'Report a problem') {
  return h(
    'a',
    {
      class: className,
      href: problemUrl(),
      target: '_blank',
      rel: 'noopener noreferrer',
      'data-key': key,
    },
    text,
  );
}

function renderCustom(v: View, id: string, nested: boolean, parentOff: boolean): HTMLElement {
  switch (id) {
    case 'review':
      return reviewCard(v);
    case 'people':
      return repostRules();
    case 'services': {
      const el = archiveServices();
      el.classList.toggle('sub', nested);
      el.classList.toggle('dim', parentOff);
      return el;
    }
    case 'postMenu':
    case 'shareMenu': {
      const el = menuEditor(id === 'postMenu' ? 'post' : 'share', (hidden) =>
        h('span', { class: 'vis' }, hidden && h('span', {}, 'Hidden'), svg(hidden ? EYE_OFF : EYE)),
      );
      // Its own section, under the feature's switch: set up while off, but dimmed.
      el.classList.toggle('dim', !stateOf('post-menus').on);
      return el;
    }
    case 'master':
      return simpleRow(
        'Eleven',
        'Off shows X the way X ships it. Your settings are kept.',
        switchControl('master', 'Eleven on', getSettings().enabled, (on) =>
          updateSettings((stored) => withEnabled(stored, on)),
        ),
      );
    case 'shortcut':
      return simpleRow(
        'Open settings',
        'From anywhere on X, or with the toolbar button.',
        h('span', { class: 'keys' }, h('kbd', {}, 'g'), ' then ', h('kbd', {}, 'x')),
      );
    case 'backup':
      return backupRow();
    case 'report':
      return simpleRow(
        'Report a problem',
        'Opens a form on GitHub, with your Eleven version, browser and version of X filled in. Nothing is sent until you submit it.',
        problemLink('pill', 'report', 'Open form'),
      );
    default: {
      // Whatever can't be seen or used here isn't reset from here either.
      const reach = features.every((f) =>
        [undefined, ...Object.keys(f.options ?? {})].every((key) => works(f, key)),
      );
      return simpleRow(
        'Reset everything',
        reach
          ? 'Back to a fresh install: settings, rules for people, archive services and post menus.'
          : 'Back to a fresh install. What isn’t on X’s new version yet is kept as you set it.',
        h(
          'button',
          {
            type: 'button',
            class: 'pill danger',
            'data-key': 'reset',
            onclick: () => {
              if (v.resetArmed) {
                updateSettings(outOfReach);
                if (works(featureOf('reposts'))) updatePeople(() => ({}));
                if (works(featureOf('archive'))) updateServices(() => defaultServices);
                if (works(featureOf('post-menus'))) updateMenus(() => ({}));
                pending = false;
              }
              v.resetArmed = !v.resetArmed;
              v.render();
            },
          },
          v.resetArmed ? 'Click again to reset' : 'Reset',
        ),
      );
    }
  }
}

function renderItem(
  v: View,
  item: Item,
  nested = false,
  parentOff = false,
  told = false,
): HTMLElement[] {
  if ('custom' in item) {
    const el = renderCustom(v, item.custom, nested, parentOff);
    if (!itemWorks(item)) {
      disable(el);
      if (!told) el.querySelector(':scope > .text')?.append(notHere());
    }
    return [el];
  }
  if ('table' in item) return [renderTable(item, told)];
  return renderRow(v, item, nested, parentOff, told);
}

function renderBlock(
  v: View,
  block: Block,
  heading = block.title,
  only?: Item[],
  pageTold = false,
): HTMLElement {
  const eyes = flatten(block.items).filter(
    (item): item is Row => 'eye' in item && !!item.eye && itemWorks(item),
  );
  const anyHidden = eyes.some(isHidden);
  const bulk =
    !only &&
    block.bulk &&
    eyes.length > 0 &&
    (anyHidden || block.bulk === 'both') &&
    h(
      'button',
      {
        type: 'button',
        class: 'link',
        'data-key': `bulk|${heading}`,
        onclick: () => commit(undefined, ...eyes.map((row) => setHidden(row, !anyHidden))),
      },
      anyHidden ? 'Show all' : 'Hide all',
    );
  const link = block.link;
  const shown = only ?? block.items;
  // Without a heading to say it under, the rows say it.
  const blockTold = !pageTold && !!heading && noneWork(shown);
  const told = pageTold || blockTold;
  // A block holding only the bug-report link stays crisp while the rest of the settings dim.
  const live =
    shown.length > 0 && shown.every((item) => 'custom' in item && item.custom === 'report');
  return h(
    'section',
    { class: live ? 'block live' : 'block' },
    (heading || bulk) &&
      h(
        'div',
        { class: 'bhead' },
        h(
          'div',
          { class: 'text' },
          heading &&
            h('h3', {}, heading, !only && block.preview && v.previewMark(block.preview, heading)),
          !only && block.description && h('p', {}, block.description),
          blockTold && h('p', {}, NOT_HERE),
        ),
        bulk,
      ),
    // A search result stands alone: its parent row may not be among them.
    ...(only
      ? only.flatMap((item) =>
          renderItem(v, { ...item, children: undefined } as Item, false, false, told),
        )
      : block.items.flatMap((item) => renderItem(v, item, false, false, told))),
    !only &&
      link &&
      h(
        'div',
        { class: 'more' },
        h(
          'button',
          { type: 'button', class: 'link', onclick: () => go(v, link.to) },
          `${link.text} ›`,
        ),
      ),
    !only && block.note && h('p', { class: 'fine' }, block.note),
  );
}

function go(v: View, id: string) {
  pageId = id;
  v.query = '';
  v.resetArmed = false;
  v.review = false;
  const search = v.root.querySelector<HTMLInputElement>('.search');
  if (search) search.value = '';
  v.root.querySelector('.frame')?.setAttribute('data-pane', 'detail');
  v.render();
  const detail = v.root.querySelector('.detail');
  if (detail) detail.scrollTop = 0;
}

/**
 * The rows on `page` the reader has changed, as edits that put each back to its default: the ones
 * that work on this client, or the ones that don't.
 */
function changes(page: Page, here = true): Change[] {
  const stored = getStored().features ?? {};
  const out: Change[] = [];
  for (const item of page.blocks.flatMap((block) => flatten(block.items))) {
    if ('custom' in item) continue;
    const feature = featureOf('table' in item ? item.table : item.feature);
    const saved = stored[feature.id];
    const keys = 'table' in item ? item.options : item.option ? [item.option] : [];
    const edits: Change[] = [];
    for (const key of keys) {
      const option = feature.options?.[key];
      if (option && saved?.opts?.[key] !== undefined && works(feature, key) === here) {
        edits.push(setOption(feature, key, option.default));
      }
    }
    if (
      !('table' in item) &&
      isSwitch(item) &&
      saved?.on !== undefined &&
      works(feature) === here
    ) {
      if (typeof feature.default === 'boolean') edits.push(setOn(feature, feature.default));
    }
    // One row, one change, however many values it holds.
    if (edits.length) out.push((s) => edits.reduce((next, edit) => edit(next), s));
  }
  return out;
}

function renderDetail(v: View): HTMLElement[] {
  const settings = getSettings();
  const back = h(
    'button',
    {
      type: 'button',
      class: 'round back',
      'aria-label': 'Back',
      onclick: () => {
        go(v, pageId);
        v.root.querySelector('.frame')?.setAttribute('data-pane', 'list');
      },
    },
    '←',
  );
  const head = (title: string, intro: string, note?: string) =>
    h(
      'div',
      { class: 'dhead' },
      back,
      h('div', {}, h('h2', {}, title), h('p', {}, intro), note && h('p', {}, note)),
    );
  const sitsOut = !runsOn(getClient());
  const out: HTMLElement[] = [];

  if (v.query) {
    out.push(head('Search', 'Matching settings, wherever they live.'));
    for (const page of pages) {
      for (const block of page.blocks) {
        const found = flatten(block.items).filter((item) => finds(page, block, item, v.query));
        if (!found.length) continue;
        const heading = block.title ? `${page.title} · ${block.title}` : page.title;
        out.push(renderBlock(v, block, heading, found));
      }
    }
    if (out.length === 1) out.push(h('p', { class: 'empty' }, 'No settings match.'));
  } else {
    const page = pages.find((p) => p.id === pageId) ?? pages[0];
    if (!page) return out;
    const told = noneWork(page.blocks.flatMap((block) => block.items));
    out.push(head(page.title, page.intro, told ? NOT_HERE : undefined));
    // The welcome says what Eleven has already done, which is nothing where it sits the page out.
    if (v.welcome && !sitsOut) {
      out.push(
        h(
          'div',
          { class: 'banner welcome' },
          h('b', {}, 'Welcome to Eleven'),
          h(
            'p',
            {},
            'X is already calmer. Everything Eleven does is on these pages, and changes apply as you make them.',
          ),
          h('p', {}, 'Come back any time with the Eleven link in X’s menu, or g then x.'),
        ),
      );
    }
    if (sitsOut) {
      out.push(
        h('div', { class: 'banner' }, `${UNSUPPORTED} Your settings are kept. `, problemLink()),
      );
    } else if (!settings.enabled && page.id !== 'eleven') {
      out.push(
        h(
          'div',
          { class: 'banner' },
          'Eleven is off, so X looks the way X ships it. Your settings are kept.',
        ),
      );
    }
    out.push(...page.blocks.map((block) => renderBlock(v, block, block.title, undefined, told)));
    const changed = changes(page);
    const version = chrome.runtime.getManifest().version;
    out.push(
      h(
        'div',
        { class: 'foot' },
        page.id === 'eleven'
          ? `Eleven ${version} · Unofficial. Not affiliated with X.`
          : changed.length
            ? h(
                'button',
                {
                  type: 'button',
                  class: 'link',
                  'data-key': 'reset-page',
                  onclick: () => commit(undefined, ...changed),
                },
                `Reset this page (${changed.length} changed)`,
              )
            : // Changes that can't be reset from here are no defaults, but not worth a line.
              changes(page, false).length
              ? undefined
              : 'This page is at Eleven’s defaults.',
      ),
    );
  }

  if (pending) {
    out.push(
      h(
        'div',
        { class: 'pending' },
        h('span', {}, 'Some changes apply to posts X loads from now on.'),
        h(
          'button',
          {
            type: 'button',
            class: 'pill',
            'data-key': 'reload',
            onclick: () => flushSettings().finally(() => location.reload()),
          },
          'Reload X now',
        ),
      ),
    );
  }
  return out;
}

function renderList(v: View): HTMLElement[] {
  const settings = shownSettings(getSettings());
  const context = {
    rules: Object.values(getPeople()).filter((person) => person.reposts).length,
    menus: getMenus(),
    version: chrome.runtime.getManifest().version,
  };
  const out: HTMLElement[] = [];
  let group: string | undefined;
  for (const page of pages) {
    const found = v.query
      ? page.blocks.flatMap((block) =>
          flatten(block.items).filter((item) => finds(page, block, item, v.query)),
        ).length
      : 0;
    if (v.query && !found) continue;
    if (!v.query && page.group !== group) {
      group = page.group;
      out.push(h('div', { class: 'group' }, group));
    }
    out.push(
      h(
        'button',
        {
          type: 'button',
          class: 'page',
          'data-key': `page|${page.id}`,
          'aria-current': !v.query && page.id === pageId ? 'page' : undefined,
          onclick: () => go(v, page.id),
        },
        h(
          'span',
          { class: 'text' },
          h('span', { class: 'title' }, page.title),
          h(
            'span',
            { class: 'status' },
            v.query
              ? `${found} ${found === 1 ? 'match' : 'matches'}`
              : noneWork(page.blocks.flatMap((block) => block.items))
                ? NOT_HERE
                : page.status(settings, context),
          ),
        ),
        h('span', { class: 'chevron' }, svg(CHEVRON)),
      ),
    );
  }
  if (!out.length) out.push(h('p', { class: 'empty' }, 'No settings match.'));
  return out;
}

/**
 * One floating preview popover shared by every `?` mark in the settings view. Appended to `.frame`
 * (outside `.detail`'s scrolling overflow) so it is never clipped, kept horizontally inside the
 * settings column, and flipped upward when there is no room below.
 */
function previewController(
  root: ShadowRoot,
  frame: HTMLElement,
  detail: HTMLElement,
  signal: AbortSignal,
) {
  let active: { mark: HTMLButtonElement; pop: HTMLElement; pinned: boolean } | undefined;
  let leaveTimer: ReturnType<typeof setTimeout> | undefined;

  const cancelLeave = () => {
    if (!leaveTimer) return;
    clearTimeout(leaveTimer);
    leaveTimer = undefined;
  };

  const close = (): boolean => {
    cancelLeave();
    if (!active) return false;
    active.mark.classList.remove('open');
    active.mark.setAttribute('aria-expanded', 'false');
    active.mark.removeAttribute('aria-describedby');
    active.pop.remove();
    active = undefined;
    return true;
  };

  const scheduleClose = (mark: HTMLButtonElement) => {
    cancelLeave();
    leaveTimer = setTimeout(() => {
      leaveTimer = undefined;
      if (active?.mark === mark && !active.pinned && root.activeElement !== mark) close();
    }, 80);
  };

  const place = (mark: HTMLButtonElement, pop: HTMLElement) => {
    const fr = frame.getBoundingClientRect();
    const col = detail.getBoundingClientRect();
    const m = mark.getBoundingClientRect();
    const box = pop.getBoundingClientRect();
    const pad = 8;
    const gap = 8;
    const fitsColumn = col.width >= box.width + pad * 2;
    const minLeft = (fitsColumn ? col.left : fr.left) + pad;
    const maxLeft = Math.max(minLeft, (fitsColumn ? col.right : fr.right) - box.width - pad);
    const left = Math.max(minLeft, Math.min(m.left - pad, maxLeft));

    const pendingBar = detail.querySelector<HTMLElement>('.pending');
    const topEdge = Math.max(col.top, fr.top) + pad;
    const bottomEdge =
      Math.min(
        col.bottom,
        fr.bottom,
        pendingBar ? pendingBar.getBoundingClientRect().top : Number.POSITIVE_INFINITY,
      ) - pad;
    const below = bottomEdge - (m.bottom + gap);
    const above = m.top - gap - topEdge;
    const rawTop =
      below >= box.height || below >= above ? m.bottom + gap : m.top - gap - box.height;
    const top = Math.max(topEdge, Math.min(rawTop, Math.max(topEdge, bottomEdge - box.height)));

    pop.style.left = `${Math.round(left - fr.left)}px`;
    pop.style.top = `${Math.round(top - fr.top)}px`;
  };

  const open = (key: string, mark: HTMLButtonElement, pinned: boolean) => {
    const entry = previews[key];
    if (!entry) return;
    cancelLeave();
    if (active?.mark === mark) {
      if (pinned) active.pinned = true;
      return;
    }
    close();
    const pop = h(
      'div',
      { id: 'eleven-preview-popover', class: 'preview-pop', role: 'tooltip' },
      entry.draw(),
      h('p', {}, entry.caption),
    );
    pop.addEventListener('pointerenter', cancelLeave);
    pop.addEventListener('pointerleave', () => {
      if (active?.mark === mark && !active.pinned && root.activeElement !== mark) {
        scheduleClose(mark);
      }
    });
    frame.append(pop);
    mark.classList.add('open');
    mark.setAttribute('aria-expanded', 'true');
    mark.setAttribute('aria-describedby', 'eleven-preview-popover');
    active = { mark, pop, pinned };
    place(mark, pop);
  };

  const mark = (key: string, label: string): HTMLButtonElement | undefined => {
    if (!(key in previews)) return undefined;
    const button = h(
      'button',
      {
        type: 'button',
        class: 'q',
        'aria-label': `Show preview of ${label}`,
        'aria-expanded': 'false',
      },
      '?',
    );
    button.addEventListener('pointerenter', (event) => {
      if (event.pointerType === 'touch') return;
      if (active?.pinned && active.mark !== button) return;
      open(key, button, false);
    });
    button.addEventListener('pointerleave', () => {
      if (active?.mark === button && !active.pinned && root.activeElement !== button) {
        scheduleClose(button);
      }
    });
    button.addEventListener('focus', () => open(key, button, false));
    button.addEventListener('blur', () => {
      if (active?.mark === button && !active.pinned) close();
    });
    button.addEventListener('click', (event) => {
      event.stopPropagation();
      if (active?.mark === button && active.pinned) close();
      else open(key, button, true);
    });
    return button;
  };

  detail.addEventListener('scroll', close, { passive: true, signal });
  window.addEventListener('resize', close, { signal });
  document.addEventListener(
    'pointerdown',
    (event) => {
      if (!active) return;
      const path = event.composedPath();
      if (!path.includes(active.mark) && !path.includes(active.pop)) close();
    },
    { capture: true, signal },
  );
  signal.addEventListener('abort', close);

  return { mark, close };
}

/** How often one opening of the view is put back before X is left to have its way. */
const MAX_RETURNS = 5;

/**
 * On X's new client React's first render empties <body>, and a view opened before it (a deep
 * link, the keyboard) goes with the rest. It is put back as it was: the same node, so everything
 * but the keyboard focus and what was scrolled is still in it. Closing the view aborts `signal`,
 * so one the reader closed never comes back.
 */
function keepInPage(
  own: HTMLElement,
  root: ShadowRoot,
  frame: HTMLElement,
  place: () => void,
  signal: AbortSignal,
) {
  let focused: HTMLElement | undefined;
  const scrolled = new Map<Element, number>();
  frame.addEventListener('focusin', (event) => {
    focused = event.target as HTMLElement;
  });
  frame.addEventListener('focusout', () => {
    // Being taken out of the page can look like losing focus: only count it while still in it.
    queueMicrotask(() => {
      if (own.isConnected && !root.activeElement) focused = undefined;
    });
  });
  frame.addEventListener(
    'scroll',
    (event) => {
      const pane = event.target as Element;
      scrolled.set(pane, pane.scrollTop);
    },
    { capture: true, passive: true },
  );

  let returns = 0;
  const observer = new MutationObserver(() => {
    if (own.isConnected || getClient() !== 'new' || !document.body) return;
    // Something keeps taking it out: closed, for good, rather than fought over.
    if (++returns > MAX_RETURNS) return closeSettings();
    document.body.append(own);
    observer.observe(document.body, { childList: true });
    document.documentElement.dataset.elevenSettings = '';
    applyTheme(frame);
    place();
    for (const [pane, top] of scrolled) pane.scrollTop = top;
    const elsewhere = document.activeElement !== document.body && document.activeElement !== own;
    if (focused?.isConnected && !elsewhere) focused.focus({ preventScroll: true });
  });
  // <html> too, in case it is <body> itself that is replaced.
  observer.observe(document.documentElement, { childList: true });
  observer.observe(document.body, { childList: true });
  signal.addEventListener('abort', () => observer.disconnect());
}

/**
 * Opens the settings. `focus` is a page id or a feature id (the page it lives on, with its rows
 * flashed), from a deep link.
 */
export function openSettings(options: { focus?: string; welcome?: boolean } = {}) {
  if (host) closeSettings();
  controller = new AbortController();
  const { signal } = controller;

  host = h('div', { id: 'eleven-settings-host' });
  const root = host.attachShadow({ mode: 'open' });
  const style = h('style');
  style.textContent = base + css;

  const search = h('input', {
    type: 'search',
    class: 'search',
    placeholder: 'Search settings',
    'aria-label': 'Search settings',
  });
  const master = h('input', { type: 'checkbox', role: 'switch', 'aria-label': 'Eleven on' });
  const list = h('nav', { class: 'list', 'aria-label': 'Settings pages' });
  const detail = h('div', { class: 'detail' });
  const frame = h(
    'div',
    {
      class: 'frame ui',
      role: 'dialog',
      'aria-label': 'Eleven settings',
      'data-pane': 'list',
      // Focusable, so a click on empty space keeps the focus (and the keys) in the view.
      tabindex: -1,
    },
    h(
      'div',
      { class: 'panes' },
      h(
        'div',
        { class: 'listpane' },
        h(
          'header',
          { class: 'lhead' },
          h('h1', {}, 'Eleven'),
          h('label', { class: 'switch', title: 'Turn all of Eleven on or off' }, master, h('span')),
          h(
            'button',
            {
              type: 'button',
              class: 'round',
              'aria-label': 'Close settings',
              title: 'Close (Esc)',
              onclick: closeSettings,
            },
            '✕',
          ),
        ),
        h('div', { class: 'searchwrap' }, search),
        list,
      ),
      detail,
    ),
  );

  if (options.focus) {
    const page = pages.find(
      (p) =>
        p.id === options.focus ||
        p.blocks.some((block) =>
          flatten(block.items).some(
            (item) =>
              ('table' in item ? item.table : 'feature' in item && item.feature) === options.focus,
          ),
        ),
    );
    if (page) pageId = page.id;
  }

  const preview = previewController(root, frame, detail, signal);

  const v: View = {
    root,
    signal,
    query: '',
    review: false,
    resetArmed: false,
    welcome: options.welcome === true,
    flash: options.focus && byId.has(options.focus) ? options.focus : undefined,
    notes: new Map(),
    total: 0,
    previewMark: preview.mark,
    render() {
      const active = root.activeElement as HTMLElement | null;
      master.checked = getSettings().enabled;
      frame.classList.toggle('disabled', !getSettings().enabled || !runsOn(getClient()));
      list.replaceChildren(...renderList(v));
      // A slider being dragged must not be rebuilt under the pointer.
      if (draggingRange) return;
      preview.close();
      const key = active?.dataset.key;
      detail.replaceChildren(...renderDetail(v));
      if (key) root.querySelector<HTMLElement>(`[data-key="${CSS.escape(key)}"]`)?.focus();
    },
  };
  view = v;

  // Follow X's theme when it paints late or changes.
  applyTheme(frame);
  onThemeChange(() => applyTheme(frame), signal);

  // The view starts where X's content does: at the right edge of the column holding X's menu.
  // Without that column (signed out, or a window too narrow for it) it takes the whole window.
  const place = () => {
    const right = document.querySelector(MENU_COLUMN)?.getBoundingClientRect().right ?? 0;
    const beside = right > 0 && innerWidth - right >= 600;
    frame.style.left = beside ? `${Math.round(right)}px` : '0';
    frame.classList.toggle('whole', !beside);
  };
  const resize = new ResizeObserver(place);
  watch(MENU_COLUMN, (column) => resize.observe(column), signal);
  window.addEventListener('resize', place, { signal });
  place();

  master.addEventListener('change', () =>
    updateSettings((stored) => withEnabled(stored, master.checked)),
  );
  search.addEventListener('input', () => {
    v.query = search.value.trim().toLowerCase();
    if (v.query) frame.setAttribute('data-pane', 'detail');
    v.render();
  });

  const offSettings = onSettings(v.render);
  const offPeople = onPeopleChanged(v.render);
  const offMenus = onMenusChanged(v.render);
  const offServices = onServicesChanged(v.render);
  signal.addEventListener('abort', () => {
    resize.disconnect();
    offSettings();
    offPeople();
    offMenus();
    offServices();
  });

  // Keys pressed in here must not reach X's one-key shortcuts ("n" opens the composer, which
  // would open unseen under the view). That also keeps them from Eleven's own "g then x", so
  // the view listens for it itself.
  let pendingG = Number.NEGATIVE_INFINITY;
  for (const type of ['keydown', 'keypress', 'keyup'] as const) {
    host.addEventListener(type, (event) => {
      event.stopPropagation();
      if (type !== 'keydown') return;
      if (event.key === 'Escape') {
        if (preview.close()) return;
        return closeSettings();
      }
      const target = event.composedPath()[0] as HTMLElement | undefined;
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      if (target && /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName)) return;
      if (event.key === 'g') pendingG = event.timeStamp;
      else if (event.key === 'x' && event.timeStamp - pendingG < 1000) closeSettings();
    });
  }
  document.addEventListener(
    'keydown',
    (event) => {
      if (event.key === 'Escape') {
        if (preview.close()) return;
        closeSettings();
      }
    },
    { signal },
  );
  // Picking something in X's menu means going there.
  document.addEventListener(
    'click',
    (event) => {
      const target = event.target as Element | null;
      if (target?.closest?.(`:is(${MENU_COLUMN}) a[href], ${newClientMenu.openers}`)) {
        closeSettings();
      }
    },
    { capture: true, signal },
  );
  // The feed is still under the view: a wheel that has nothing left to scroll here stops, where
  // it would otherwise scroll X's page unseen (and have it load more).
  frame.addEventListener(
    'wheel',
    (event) => {
      const pane = (event.composedPath()[0] as Element | undefined)?.closest?.('.list, .detail');
      const room = pane
        ? event.deltaY < 0
          ? pane.scrollTop > 0
          : pane.scrollTop + pane.clientHeight < pane.scrollHeight - 1
        : false;
      if (!room) event.preventDefault();
    },
    { passive: false },
  );

  root.append(style, frame);
  document.body.append(host);
  document.documentElement.dataset.elevenSettings = '';
  menuCurrent(true);
  v.render();
  keepInPage(host, root, frame, place, signal);

  for (const feature of features) {
    feature
      .note?.()
      .then((text) => {
        if (!text || view !== v) return;
        v.notes.set(feature.id, text);
        v.render();
      })
      .catch(() => {});
  }
  loadStats()
    .then((stats) => {
      v.total = Object.values(stats.total).reduce((sum, n) => sum + n, 0);
      if (view === v && v.total) v.render();
    })
    .catch(() => {});

  if (options.focus || options.welcome) frame.setAttribute('data-pane', 'detail');
  else search.focus();
  root.querySelector('.flash')?.scrollIntoView({ block: 'center' });
  // The rows flash once; a later render (a count arriving) must not start it again for good.
  setTimeout(() => {
    v.flash = undefined;
  }, 1600);
}
