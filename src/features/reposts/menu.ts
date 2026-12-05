import { type Treatment, treatmentChoices } from '../../core/collapse.ts';
import { h } from '../../core/dom.ts';
import { getPeople, updatePeople, withRepostRule } from '../../core/people.ts';
import type { Reposter } from '../../core/tweets.ts';
import { segmented } from '../../ui/controls.ts';
import { closeMenu, openMenu } from '../../ui/menu.ts';

const choices = [{ value: 'default', label: 'Default' }, ...treatmentChoices] as const;

/**
 * A small menu at the pointer for one account's reposts: Default follows the Reposts setting,
 * the rest is a rule for this person alone.
 */
export function openRepostMenu(reposter: Reposter, at: { x: number; y: number }) {
  const title = `Reposts from @${reposter.handle}`;
  const control = segmented(choices, title, (value) => {
    const rule: Treatment | undefined = value === 'default' ? undefined : value;
    updatePeople((people) => withRepostRule(people, reposter.id, reposter.handle, rule));
    closeMenu();
  });
  control.set(getPeople()[reposter.id]?.reposts ?? 'default');

  openMenu(title, at, [
    h('h4', {}, title),
    control.el,
    h('p', {}, 'Their own posts and replies aren’t affected.'),
  ]);
}
