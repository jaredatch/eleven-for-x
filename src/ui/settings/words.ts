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

const keyOf = (part: 'case' | 'inside' | 'remove', text: string) => `words|${part}|${text}`;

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

  const rowEls: HTMLTableRowElement[] = entries.map((compiled, i) => {
    const { entry, raw, pattern, error, detail } = compiled;
    const invalid = Boolean(error);

    const caseBox = h('input', {
      type: 'checkbox',
      'data-key': keyOf('case', raw),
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
      'data-key': keyOf('inside', raw),
      'aria-label': `${raw}: Inside longer words`,
      disabled: pattern,
      onchange: () => {
        insideBox.focus();
        toggleOption(raw, 'inside', insideBox.checked);
      },
    });
    insideBox.checked = !pattern && entry.inside === true;

    return h(
      'tr',
      { class: invalid ? 'word invalid' : 'word', 'data-word': raw },
      h(
        'th',
        { scope: 'row', class: 'word-name' },
        h('span', { class: 'word-text', dir: 'auto' }, raw),
        invalid && h('span', { class: 'word-invalid', title: detail ?? error }, error),
      ),
      h(
        'td',
        { class: 'word-cell' },
        h('label', { class: pattern ? 'word-check off' : 'word-check' }, caseBox),
      ),
      h(
        'td',
        { class: 'word-cell' },
        h('label', { class: pattern ? 'word-check off' : 'word-check' }, insideBox),
      ),
      h(
        'td',
        { class: 'word-cell word-act' },
        h(
          'button',
          {
            type: 'button',
            class: 'remove',
            'data-key': keyOf('remove', raw),
            'aria-label': `Remove ${raw}`,
            title: `Remove ${raw}`,
            onclick: () => {
              // Pick the neighbor view.ts should focus after redrawing: next row, else previous,
              // else the add field when removing the only entry.
              const neighbor = entries[i + 1] ?? entries[i - 1];
              if (neighbor) {
                table
                  .querySelector<HTMLElement>(
                    `[data-key="${CSS.escape(keyOf('remove', neighbor.raw))}"]`,
                  )
                  ?.focus();
              } else {
                input.focus();
              }
              updateWords((list) => list.filter((item) => item.text !== raw));
            },
          },
          '✕',
        ),
      ),
    );
  });

  const table = h(
    'table',
    { class: 'word-table', 'aria-label': 'Words and phrases' },
    h(
      'colgroup',
      {},
      h('col'),
      h('col', { class: 'word-col-case' }),
      h('col', { class: 'word-col-inside' }),
      h('col', { class: 'word-col-remove' }),
    ),
    h(
      'thead',
      {},
      h(
        'tr',
        { class: 'word-head' },
        h('th', { scope: 'col' }, h('span', { class: 'sr-only' }, 'Word or phrase')),
        h('th', { scope: 'col', class: 'th' }, 'Match capitals'),
        h('th', { scope: 'col', class: 'th' }, 'Inside longer words'),
        h('th', { scope: 'col' }, h('span', { class: 'sr-only' }, 'Remove')),
      ),
    ),
    h('tbody', {}, ...rowEls),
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
      root.querySelector<HTMLElement>(`[data-key="${CSS.escape(keyOf('remove', text))}"]`)?.focus();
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
        'Each one matches whole words, in capitals or not. The list stays on this device.',
      ),
    ),
    add,
    full && h('div', { class: 'muted' }, `Limit of ${MAX_WORDS} entries reached.`),
    entries.length ? table : h('p', { class: 'none' }, 'No words yet.'),
  );
}
