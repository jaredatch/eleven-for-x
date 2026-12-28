import { h } from '../../core/dom.ts';
import type { Feature } from '../../core/feature.ts';
import {
  type ResolvedFeature,
  type StoredSettings,
  withFeatureOn,
  withOption,
} from '../../core/settings.ts';

/**
 * The one-press setup at the top of the Home feed page: puts Home on Following in Recent order
 * with Catch-up on, without hiding For you or changing Catch-up's stop option. Nothing of its own
 * is stored; it reads the three settings as they apply on this client.
 */

export const FOLLOWING_SETUP_NEEDS = [
  ['following', 'open'],
  ['following', 'sort'],
  ['catch-up'],
] as const;

export function isFollowingSetUp(
  following: ResolvedFeature | undefined,
  catchUp: ResolvedFeature | undefined,
): boolean {
  return (
    following?.options.open === true && following?.options.sort === 'recent' && catchUp?.on === true
  );
}

export function applyFollowingSetup(
  stored: StoredSettings,
  following: Feature,
  catchUp: Feature,
): StoredSettings {
  let next = withOption(stored, following, 'open', true);
  next = withOption(next, following, 'sort', 'recent');
  return withFeatureOn(next, catchUp, true);
}

export function followingSetup(done: boolean, apply: () => void): HTMLElement {
  return h(
    'div',
    { class: 'row' },
    h(
      'div',
      { class: 'text' },
      h('div', { class: 'lbl' }, 'Catch up with people you follow'),
      h(
        'div',
        { class: 'desc' },
        'Opens Home on Following, newest first, and marks where you left off. For you stays one click away.',
      ),
    ),
    done
      ? h('span', { class: 'muted' }, 'All set')
      : h(
          'button',
          { type: 'button', class: 'pill', 'data-key': 'following-setup', onclick: apply },
          'Set up',
        ),
  );
}
