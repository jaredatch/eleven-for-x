import { treatmentChoices } from '../../core/collapse.ts';
import { h } from '../../core/dom.ts';
import {
  getPeople,
  hasAnyRule,
  type OverrideTreatment,
  type PostTreatment,
  updatePeople,
  withoutPerson,
  withPersonRule,
} from '../../core/people.ts';
import { segmented } from '../controls.ts';

const postChoices = [
  { value: 'default', label: 'Default' },
  { value: 'collapse', label: 'Collapse' },
  { value: 'hide', label: 'Hide' },
] as const;

const overrideChoices = [{ value: 'default', label: 'Default' }, ...treatmentChoices] as const;

export interface PeopleRulesState {
  postsOn: boolean;
  repostsOn: boolean;
}

/** Four or more choices use a menu, matching `choiceControl` in settings/view.ts. */
function menuControl<V extends string>(
  key: string,
  label: string,
  choices: readonly { value: V; label: string }[],
  value: V,
  neutral: V,
  pick: (value: V) => void,
): HTMLSelectElement {
  const select = h(
    'select',
    {
      class: value === neutral ? 'select' : 'select act',
      'aria-label': label,
      'data-key': key,
      onchange: () => pick(select.value as V),
    },
    ...choices.map((choice) => h('option', { value: choice.value }, choice.label)),
  );
  select.value = value;
  return select;
}

/**
 * The reader's rules for single accounts (posts, reposts, quote posts), on the People page: the
 * one place a rule that hides someone's posts, reposts or quote posts can be changed or removed,
 * since nothing of theirs is left in the timeline to click.
 */
export function peopleRules(
  state: PeopleRulesState = { postsOn: true, repostsOn: true },
): HTMLElement {
  const entries = Object.entries(getPeople()).filter(([, person]) => hasAnyRule(person));
  const rows = h(
    'div',
    { class: 'people' },
    ...entries.map(([id, person]) => {
      const { handle } = person;
      const posts = segmented(
        postChoices,
        `Posts from @${handle}`,
        (value) => {
          const rule: PostTreatment | undefined = value === 'default' ? undefined : value;
          updatePeople((people) => withPersonRule(people, id, handle, 'posts', rule));
        },
        'default',
      );
      posts.set(person.posts ?? 'default');
      for (const [i, button] of posts.buttons.entries()) {
        button.dataset.key = `person|${id}|posts|${postChoices[i]?.value}`;
      }

      const reposts = menuControl(
        `person|${id}|reposts`,
        `Reposts from @${handle}`,
        overrideChoices,
        person.reposts ?? 'default',
        'default',
        (value) => {
          const rule: OverrideTreatment | undefined = value === 'default' ? undefined : value;
          updatePeople((people) => withPersonRule(people, id, handle, 'reposts', rule));
        },
      );

      const quotes = menuControl(
        `person|${id}|quotes`,
        `Quote posts from @${handle}`,
        overrideChoices,
        person.quotes ?? 'default',
        'default',
        (value) => {
          const rule: OverrideTreatment | undefined = value === 'default' ? undefined : value;
          updatePeople((people) => withPersonRule(people, id, handle, 'quotes', rule));
        },
      );

      return h(
        'div',
        { class: 'person', 'data-person': id },
        h(
          'div',
          { class: 'person-head' },
          h('span', { class: 'handle' }, `@${handle}`),
          h(
            'button',
            {
              type: 'button',
              class: 'remove',
              'aria-label': `Remove all rules for @${handle}`,
              title: 'Remove all rules for this account',
              'data-key': `person|${id}|remove`,
              onclick: () => updatePeople((people) => withoutPerson(people, id)),
            },
            '✕',
          ),
        ),
        h(
          'div',
          { class: state.postsOn ? 'person-rule' : 'person-rule dim' },
          h('span', { class: 'rule-name' }, 'Posts'),
          posts.el,
        ),
        h(
          'div',
          { class: state.repostsOn ? 'person-rule' : 'person-rule dim' },
          h('span', { class: 'rule-name' }, 'Reposts'),
          reposts,
        ),
        h(
          'div',
          { class: state.repostsOn ? 'person-rule' : 'person-rule dim' },
          h('span', { class: 'rule-name' }, 'Quote posts'),
          quotes,
        ),
      );
    }),
  );
  if (!entries.length) rows.append(h('p', { class: 'none' }, 'No rules yet.'));
  return h('div', { class: 'row stacked' }, rows);
}
