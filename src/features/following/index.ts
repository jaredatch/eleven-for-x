import { watch } from '../../core/dom.ts';
import { defineFeature } from '../../core/feature.ts';
import { xPage } from '../../x/page.ts';
import { newHomeTab, sel } from '../../x/selectors.ts';

export default defineFeature({
  id: 'following',
  name: 'Following',
  description: 'Which tab Home opens on, and the order Following is in.',
  // Three independent choices. The order and the hidden tab press nothing of X's; opening on
  // Following does (it selects X's tab), so it is its own switch and off for a new install.
  default: 'options',
  newClient: true,
  keywords: ['for you', 'chronological', 'latest', 'algorithm', 'home', 'recent'],
  options: {
    open: {
      type: 'toggle',
      default: false,
      label: 'Open Home on Following',
      description: 'Instead of For you. You can still pick For you by hand.',
    },
    sort: {
      type: 'choice',
      default: 'popular',
      label: 'Following order',
      description: 'Popular is X’s ranking. Recent is newest first.',
      neutral: 'popular',
      choices: [
        { value: 'popular', label: 'Popular' },
        { value: 'recent', label: 'Recent' },
      ],
    },
    hideForYou: { type: 'toggle', default: false, label: 'Hide the For you tab' },
  },
  page: (options) => ({ followingRecent: options.sort === 'recent' }),
  run(ctx) {
    if (!ctx.options.open) return;
    // Switch once per arrival on Home, so choosing For you by hand still works. A wait for
    // tabs that never came (the reader left first) ends with the page it was for.
    let waiting: AbortController | undefined;
    ctx.onRoute((route) => {
      waiting?.abort();
      waiting = undefined;
      if (route.name !== 'home') return;
      const arrival = new AbortController();
      waiting = arrival;
      if (xPage().client === 'new') {
        watch(
          newHomeTab(),
          () => {
            if (arrival.signal.aborted || location.pathname !== route.path) return;
            const forYou = document.querySelector<HTMLElement>(newHomeTab('for-you'));
            const following = document.querySelector<HTMLElement>(newHomeTab('following'));
            if (!forYou || !following) return;
            arrival.abort();
            if (forYou.getAttribute('aria-selected') === 'true') following.click();
          },
          arrival.signal,
        );
        return;
      }
      watch(
        sel.homeTabs,
        (tabs) => {
          if (arrival.signal.aborted || location.pathname !== route.path) return;
          const [forYou, following] = tabs.querySelectorAll<HTMLElement>(
            ':scope > div > [role="tab"]',
          );
          // The route changes before X swaps the page, so the tabs of the page being left (a
          // profile, search, notifications) can still be here. Theirs are links; Home's are not.
          if (!forYou || forYou.matches('a[href]')) return;
          arrival.abort();
          if (forYou.getAttribute('aria-selected') === 'true') following?.click();
        },
        arrival.signal,
      );
    });
    return () => waiting?.abort();
  },
});
