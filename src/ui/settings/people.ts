import { treatmentChoices } from '../../core/collapse.ts';
import { h } from '../../core/dom.ts';
import { getPeople, updatePeople, withRepostRule } from '../../core/people.ts';
import { segmented } from '../controls.ts';

/**
 * The reader's rules for single accounts' reposts, on the People page: the one place a rule
 * that hides someone's reposts can be changed or removed, since nothing of theirs is left in
 * the timeline to click.
 */
export function repostRules(): HTMLElement {
  const rules = Object.entries(getPeople()).filter(([, person]) => person.reposts);
  const rows = h(
    'div',
    { class: 'people' },
    ...rules.map(([id, { handle, reposts }]) => {
      const control = segmented(
        treatmentChoices,
        `Reposts from @${handle}`,
        (value) => updatePeople((people) => withRepostRule(people, id, handle, value)),
        'show',
      );
      control.set(reposts);
      return h(
        'div',
        { class: 'person' },
        h('span', { class: 'handle' }, `@${handle}`),
        control.el,
        h(
          'button',
          {
            type: 'button',
            class: 'remove',
            'aria-label': `Remove the rule for @${handle}`,
            title: 'Remove this rule',
            onclick: () => updatePeople((people) => withRepostRule(people, id, handle, undefined)),
          },
          '✕',
        ),
      );
    }),
  );
  if (!rules.length) rows.append(h('p', { class: 'none' }, 'No rules yet.'));
  return h('div', { class: 'row stacked' }, rows);
}
