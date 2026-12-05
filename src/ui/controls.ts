import { h } from '../core/dom.ts';
import type { OptionValue } from '../core/feature.ts';

/**
 * A compact joined control: one segment per choice. `set(undefined)` selects none. `neutral` is
 * the choice that leaves X as it is: selected, it stays quiet, where any other takes the accent.
 * Styled by `.segmented` in ui.shadow.css.
 */
export function segmented<V extends string>(
  choices: readonly { value: V; label: string }[],
  label: string,
  save: (value: V) => void,
  neutral?: V,
) {
  const buttons = choices.map((choice) =>
    h(
      'button',
      {
        type: 'button',
        role: 'radio',
        'data-neutral': choice.value === neutral,
        onclick: () => save(choice.value),
      },
      choice.label,
    ),
  );
  return {
    el: h('div', { class: 'segmented', role: 'radiogroup', 'aria-label': label }, ...buttons),
    buttons,
    set(value: OptionValue | undefined) {
      for (const [i, button] of buttons.entries()) {
        button.setAttribute('aria-checked', String(choices[i]?.value === value));
      }
    },
  };
}
