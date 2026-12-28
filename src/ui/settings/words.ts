import { h } from '../../core/dom.ts';
import {
  getCompiledWords,
  MAX_WORD_LENGTH,
  MAX_WORDS,
  updateWords,
  validWord,
} from '../../core/words.ts';

/** Survives redraws within one opening of the settings; cleared on close, import and reset. */
let draft = '';

/** Discards any unsubmitted draft in the word-filter field. */
export function clearWordDraft() {
  draft = '';
}

/**
 * The reader's word filters, under Word filters on the Filters page: add a word, phrase or
 * `/pattern/flags`, see invalid patterns marked, and remove entries. Kept on this device.
 */
export function wordFilters(): HTMLElement {
  const { entries } = getCompiledWords();
  const full = entries.length >= MAX_WORDS;

  const input = h('input', {
    type: 'text',
    class: 'word-input',
    'data-key': 'words|new',
    placeholder: 'Word, phrase, or /pattern/i',
    'aria-label': 'Add a word, phrase, or pattern',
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
  add.addEventListener('submit', (event) => {
    event.preventDefault();
    if (full) return;
    const entry = validWord(input.value);
    if (!entry) return;
    draft = '';
    input.value = '';
    const already = entries.some((item) => item.raw === entry);
    const willBeFull = !already && entries.length + 1 >= MAX_WORDS;
    const root = add.getRootNode() as Document | ShadowRoot;
    // Focus the field before redrawing so view.ts restores focus inside the settings whether
    // the reader pressed Enter or clicked Add.
    if (!willBeFull) input.focus();
    updateWords((list) => (list.includes(entry) ? list : [...list, entry]));
    if (willBeFull) {
      root.querySelector<HTMLElement>(`[data-key="words|remove|${MAX_WORDS - 1}"]`)?.focus();
    }
  });

  const rows = h(
    'div',
    { class: 'words', hidden: entries.length === 0 },
    ...entries.map((entry, i) => {
      const invalid = Boolean(entry.error);
      return h(
        'div',
        { class: invalid ? 'word invalid' : 'word' },
        h('span', { class: 'word-text', dir: 'auto' }, entry.raw),
        invalid &&
          h('span', { class: 'word-invalid', title: entry.detail ?? entry.error }, entry.error),
        h(
          'button',
          {
            type: 'button',
            class: 'remove',
            'data-key': `words|remove|${i}`,
            'aria-label': `Remove ${entry.raw}`,
            title: `Remove ${entry.raw}`,
            onclick: (event) => {
              // Pick the neighbor view.ts should focus after redrawing: next row, else previous,
              // else the add field when removing the only entry.
              if (i === entries.length - 1) {
                if (i > 0) {
                  rows.querySelector<HTMLElement>(`[data-key="words|remove|${i - 1}"]`)?.focus();
                } else {
                  input.focus();
                }
              } else {
                (event.currentTarget as HTMLElement).focus();
              }
              updateWords((list) => list.filter((item) => item !== entry.raw));
            },
          },
          '✕',
        ),
      );
    }),
  );

  return h(
    'div',
    { class: 'row sub stacked' },
    h(
      'div',
      { class: 'text' },
      h('div', { class: 'lbl' }, 'Words and patterns'),
      h(
        'div',
        { class: 'desc' },
        'Plain entries match whole words (case-insensitive). Wrap a regular expression in slashes, like /airdrop|giveaway/i (flags: i, m, s, u); patterns that match empty text are ignored. Kept on this device.',
      ),
    ),
    add,
    full && h('div', { class: 'muted' }, `Limit of ${MAX_WORDS} entries reached.`),
    rows,
  );
}
