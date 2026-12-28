import { h } from '../../core/dom.ts';
import {
  getCompiledWords,
  MAX_WORD_LENGTH,
  MAX_WORDS,
  updateWords,
  validWord,
  type WordEntry,
} from '../../core/words.ts';

/** Survives redraws within one opening of the settings; cleared on close, import and reset. */
let draft = '';

/** Discards any unsubmitted draft in the word-filter field. */
export function clearWordDraft() {
  draft = '';
}

function toggleOption(text: string, field: 'case' | 'inside', checked: boolean) {
  updateWords((list) =>
    list.map((item) => {
      if (item.text !== text) return item;
      const next: WordEntry = { ...item };
      if (checked) next[field] = true;
      else delete next[field];
      return next;
    }),
  );
}

/**
 * The reader's word filters, under Word filters on the Filters page: add a word or phrase, toggle
 * Match capitals or Inside longer words, and remove entries. New entries land at the top. Kept on
 * this device.
 */
export function wordFilters(): HTMLElement {
  const { entries } = getCompiledWords();
  const full = entries.length >= MAX_WORDS;

  const input = h('input', {
    type: 'text',
    class: 'word-input',
    'data-key': 'words|new',
    placeholder: 'Add a word or phrase',
    'aria-label': 'Add a word or phrase',
    maxlength: MAX_WORD_LENGTH,
    spellcheck: 'false',
    disabled: full,
    value: draft,
  });
  input.addEventListener('input', () => {
    draft = input.value;
  });

  const submit = h(
    'button',
    { type: 'submit', class: 'link', 'data-key': 'words|add', disabled: full },
    'Add',
  );
  const add = h('form', { class: 'word-add' }, input, submit);

  const rowEls: HTMLElement[] = entries.map((compiled, i) => {
    const { entry, raw, pattern, error, detail } = compiled;
    const invalid = Boolean(error);

    const caseBox = h('input', {
      type: 'checkbox',
      'data-key': `words|case|${i}`,
      'aria-label': `${raw}: Match capitals`,
      disabled: pattern,
      onchange: () => {
        caseBox.focus();
        toggleOption(raw, 'case', caseBox.checked);
      },
    });
    caseBox.checked = !pattern && entry.case === true;

    const insideBox = h('input', {
      type: 'checkbox',
      'data-key': `words|inside|${i}`,
      'aria-label': `${raw}: Inside longer words`,
      disabled: pattern,
      onchange: () => {
        insideBox.focus();
        toggleOption(raw, 'inside', insideBox.checked);
      },
    });
    insideBox.checked = !pattern && entry.inside === true;

    return h(
      'div',
      { class: invalid ? 'word invalid' : 'word', 'data-word': raw },
      h(
        'span',
        { class: 'word-name' },
        h('span', { class: 'word-text', dir: 'auto' }, raw),
        invalid && h('span', { class: 'word-invalid', title: detail ?? error }, error),
      ),
      h('label', { class: pattern ? 'word-check off' : 'word-check' }, caseBox),
      h('label', { class: pattern ? 'word-check off' : 'word-check' }, insideBox),
      h(
        'button',
        {
          type: 'button',
          class: 'remove',
          'data-key': `words|remove|${i}`,
          'aria-label': `Remove ${raw}`,
          title: `Remove ${raw}`,
          onclick: (event) => {
            // Pick the neighbor view.ts should focus after redrawing: next row, else previous,
            // else the add field when removing the only entry.
            if (i === entries.length - 1) {
              if (i > 0) {
                table.querySelector<HTMLElement>(`[data-key="words|remove|${i - 1}"]`)?.focus();
              } else {
                input.focus();
              }
            } else {
              (event.currentTarget as HTMLElement).focus();
            }
            updateWords((list) => list.filter((item) => item.text !== raw));
          },
        },
        '✕',
      ),
    );
  });

  const table = h(
    'div',
    { class: 'word-table', role: 'group', 'aria-label': 'Words and phrases' },
    h(
      'div',
      { class: 'word-head', 'aria-hidden': 'true' },
      h('span'),
      h('span', { class: 'th' }, 'Match capitals'),
      h('span', { class: 'th' }, 'Inside longer words'),
      h('span'),
    ),
    ...rowEls,
  );

  add.addEventListener('submit', (event) => {
    event.preventDefault();
    if (full) return;
    const text = validWord(input.value);
    if (!text) return;
    draft = '';
    input.value = '';
    const existing = entries.findIndex((item) => item.raw === text);
    if (existing >= 0) {
      const row = rowEls[existing];
      if (row) {
        row.classList.remove('flash');
        void row.offsetWidth;
        row.classList.add('flash');
        row.scrollIntoView?.({ block: 'nearest' });
      }
      input.focus({ preventScroll: true });
      return;
    }
    const willBeFull = entries.length + 1 >= MAX_WORDS;
    const root = add.getRootNode() as Document | ShadowRoot;
    // Focus the field before redrawing so view.ts restores focus inside the settings whether
    // the reader pressed Enter or clicked Add.
    if (!willBeFull) input.focus();
    updateWords((list) =>
      list.length >= MAX_WORDS || list.some((item) => item.text === text)
        ? list
        : [{ text }, ...list],
    );
    if (willBeFull) {
      root.querySelector<HTMLElement>('[data-key="words|remove|0"]')?.focus();
    }
  });

  return h(
    'div',
    { class: 'row sub stacked' },
    h(
      'div',
      { class: 'text' },
      h('div', { class: 'lbl' }, 'Words and phrases'),
      h(
        'div',
        { class: 'desc' },
        'Matches whole words or phrases in any case by default. Kept on this device.',
      ),
    ),
    add,
    full && h('div', { class: 'muted' }, `Limit of ${MAX_WORDS} entries reached.`),
    entries.length ? table : h('p', { class: 'none' }, 'No words yet.'),
  );
}
