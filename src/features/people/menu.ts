import { treatmentChoices } from '../../core/collapse.ts';
import { h } from '../../core/dom.ts';
import {
  getPeople,
  type OverrideTreatment,
  onPeopleChanged,
  type PostTreatment,
  updatePeople,
  withPersonRule,
} from '../../core/people.ts';
import { segmented } from '../../ui/controls.ts';
import { closeMenu, openMenu } from '../../ui/menu.ts';

export interface PersonTarget {
  id: string;
  handle: string;
}

export interface PersonMenuOptions {
  posts?: boolean;
  reposts?: boolean;
  focus?: boolean;
  returnFocusTo?: HTMLElement | null;
}

const postChoices = [
  { value: 'default', label: 'Default' },
  { value: 'collapse', label: 'Collapse' },
  { value: 'hide', label: 'Hide' },
] as const;

const overrideChoices = [{ value: 'default', label: 'Default' }, ...treatmentChoices] as const;

let peopleOn = false;
let repostsOn = false;

export const setPeopleOn = (on: boolean) => {
  peopleOn = on;
};

export const setRepostsOn = (on: boolean) => {
  repostsOn = on;
};

/**
 * Eleven's small menu for one account's rules, opened from a post's ⋯ menu or from the
 * "Reposts from @x" hover link. Reposts and Quote posts show only while Reposts and quotes is
 * on, since that feature applies them; Posts shows while Rules for one person is on.
 */
export function openPersonMenu(
  person: PersonTarget,
  at: { x: number; y: number },
  options: PersonMenuOptions = {},
) {
  const showPosts = options.posts ?? peopleOn;
  const showReposts = options.reposts ?? repostsOn;
  if (!showPosts && !showReposts) return;

  const title = `Rules for @${person.handle}`;
  const current = getPeople()[person.id];
  const groups: HTMLElement[] = [];

  let ownEdit = false;
  const applyRule = (write: () => void) => {
    ownEdit = true;
    try {
      write();
    } finally {
      ownEdit = false;
    }
  };

  if (showPosts) {
    const control = segmented(
      postChoices,
      `Posts from @${person.handle}`,
      (value) => {
        const rule: PostTreatment | undefined = value === 'default' ? undefined : value;
        applyRule(() =>
          updatePeople((people) => withPersonRule(people, person.id, person.handle, 'posts', rule)),
        );
        control.set(value);
      },
      'default',
    );
    control.set(current?.posts ?? 'default');
    groups.push(
      h('div', { class: 'rule' }, h('span', { class: 'rule-label' }, 'Posts'), control.el),
    );
  }

  if (showReposts) {
    const reposts = segmented(
      overrideChoices,
      `Reposts from @${person.handle}`,
      (value) => {
        const rule: OverrideTreatment | undefined = value === 'default' ? undefined : value;
        applyRule(() =>
          updatePeople((people) =>
            withPersonRule(people, person.id, person.handle, 'reposts', rule),
          ),
        );
        reposts.set(value);
      },
      'default',
    );
    reposts.set(current?.reposts ?? 'default');
    groups.push(
      h('div', { class: 'rule' }, h('span', { class: 'rule-label' }, 'Reposts'), reposts.el),
    );

    const quotes = segmented(
      overrideChoices,
      `Quote posts from @${person.handle}`,
      (value) => {
        const rule: OverrideTreatment | undefined = value === 'default' ? undefined : value;
        applyRule(() =>
          updatePeople((people) =>
            withPersonRule(people, person.id, person.handle, 'quotes', rule),
          ),
        );
        quotes.set(value);
      },
      'default',
    );
    quotes.set(current?.quotes ?? 'default');
    groups.push(
      h('div', { class: 'rule' }, h('span', { class: 'rule-label' }, 'Quote posts'), quotes.el),
    );
  }

  // If another tab (or a storage merge) changes rules while this menu is open, close rather than
  // showing stale state.
  const stopPeople = onPeopleChanged(() => {
    if (!ownEdit) closeMenu();
  });

  openMenu(
    title,
    at,
    [h('h4', {}, title), ...groups, h('p', {}, 'Kept on this device. Doesn’t mute or block on X.')],
    {
      focus: options.focus,
      returnFocusTo: options.returnFocusTo,
      onClose: stopPeople,
    },
  );
}
