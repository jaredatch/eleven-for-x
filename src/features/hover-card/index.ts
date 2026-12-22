import { defineFeature } from '../../core/feature.ts';
import { accountAge, getUser, lopsidedFollows, type UserMeta } from '../../core/users.ts';
import { sel } from '../../x/selectors.ts';

const joined = new Intl.DateTimeFormat(undefined, { month: 'short', year: 'numeric' });
const count = (n: number) => n.toLocaleString('en-US');

/**
 * What X's hover card leaves out about an account: when it joined and how old that makes it,
 * and, only when it stands out, that it follows far more accounts than follow it back.
 */
export function accountLine(
  user: Pick<UserMeta, 'createdAt' | 'following' | 'followers'>,
  now = Date.now(),
): string | undefined {
  const parts: string[] = [];
  if (user.createdAt) {
    parts.push(`Joined ${joined.format(user.createdAt)}`, accountAge(user.createdAt, now));
  }
  if (lopsidedFollows(user.following, user.followers)) {
    const { following = 0, followers = 0 } = user;
    parts.push(
      followers
        ? `follows ${count(Math.round(following / followers))}× more than follow back`
        : `follows ${count(following)}, no followers`,
    );
  }
  return parts.length ? parts.join(' · ') : undefined;
}

export default defineFeature({
  id: 'hover-card',
  name: 'Account age on hover cards',
  description:
    'Point at a name to see when the account joined, and whether it follows far more people than follow it.',
  default: true,
  keywords: ['joined', 'created', 'new account', 'ratio', 'followers', 'profile', 'bot'],
  run(ctx) {
    const check = (card: HTMLElement) => {
      // The card's Following count links to /<handle>/following: that names the account, and
      // the row holding it and the Followers count is where the line goes (style.css).
      const link = card.querySelector('a[href$="/following"]');
      let row = link?.parentElement;
      while (row && row !== card && row.querySelectorAll('a').length < 2) row = row.parentElement;
      const handle = link?.getAttribute('href')?.split('/')[1];
      const user = handle ? getUser(handle) : undefined;
      const line = user && row && row !== card ? accountLine(user) : undefined;

      for (const tagged of card.querySelectorAll<HTMLElement>('[data-eleven-account]')) {
        if (tagged !== row || !line) delete tagged.dataset.elevenAccount;
      }
      if (row && line && row.dataset.elevenAccount !== line) row.dataset.elevenAccount = line;
    };
    const checkAll = () => {
      for (const card of document.querySelectorAll<HTMLElement>(sel.hoverCard)) check(card);
    };

    // X fills the card in after it appears (for someone not yet loaded, after looking them up),
    // and reuses it as the pointer moves from one name to the next.
    const observer = new MutationObserver(checkAll);
    ctx.watch(sel.hoverCard, (card) => {
      check(card);
      observer.observe(card, { childList: true, subtree: true });
    });
    ctx.onData(checkAll);

    return () => {
      observer.disconnect();
      for (const row of document.querySelectorAll<HTMLElement>('[data-eleven-account]')) {
        delete row.dataset.elevenAccount;
      }
    };
  },
});
