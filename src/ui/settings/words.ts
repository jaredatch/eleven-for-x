import { h } from '../../core/dom.ts';
import {
  getCompiledWords,
  MAX_WORD_LENGTH,
  MAX_WORDS,
  updateWords,
  validWord,
} from '../../core/words.ts';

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
  });
  const submit = h('button', { type: 'submit', class: 'link', disabled: full }, 'Add');
  const add = h('form', { class: 'word-add' }, input, submit);
  add.addEventListener('submit', (event) => {
    event.preventDefault();
    if (full) return;
    const entry = validWord(input.value);
    if (!entry) return;
    input.value = '';
    updateWords((list) => (list.includes(entry) ? list : [...list, entry]));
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
        invalid && h('span', { class: 'word-invalid', title: entry.error }, 'Invalid pattern'),
        h(
          'button',
          {
            type: 'button',
            class: 'remove',
            'aria-label': `Remove ${entry.raw}`,
            title: `Remove ${entry.raw}`,
            onclick: () => updateWords((list) => list.filter((_, at) => at !== i)),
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
        'Plain entries match whole words (case-insensitive). Wrap a regular expression in slashes, like /airdrop|giveaway/i (flags: i, m, s, u). Kept on this device.',
      ),
    ),
    add,
    full && h('div', { class: 'muted' }, `Limit of ${MAX_WORDS} entries reached.`),
    rows,
  );
}
