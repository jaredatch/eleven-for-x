import { defineFeature } from '../../core/feature.ts';
import { accountAge, getUser, lopsidedFollows, type UserMeta } from '../../core/users.ts';
import { sel } from '../../x/selectors.ts';

const joined = new Intl.DateTimeFormat(undefined, { month: 'short', year: 'numeric' });
const TAGGED = '[data-eleven-account], [data-eleven-location]';
const count = (n: number) => n.toLocaleString('en-US');

/**
 * What X's hover card leaves out about an account: when it joined and how old that makes it,
 * and, only when it stands out, that it follows far more accounts than follow it back. Where the
 * account says it is goes on a line of its own above this one. style.css draws the calendar
 * before a line that starts with "Joined".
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
    'Point at a name to see where the account says it is, when it joined, and whether it follows far more people than follow it.',
  default: true,
  keywords: [
    'location',
    'where',
    'joined',
    'created',
    'new account',
    'ratio',
    'followers',
    'profile',
    'bot',
  ],
  run(ctx) {
    const check = (card: HTMLElement) => {
      // The card's Following count links to /<handle>/following: that names the account, and
      // the row holding it and the Followers count is where the lines go (style.css).
      const link = card.querySelector('a[href$="/following"]');
      let row = link?.parentElement;
      while (row && row !== card && row.querySelectorAll('a').length < 2) row = row.parentElement;
      const handle = link?.getAttribute('href')?.split('/')[1];
      const user = handle ? getUser(handle) : undefined;
      const found = user && row && row !== card;
      const line = found ? accountLine(user) : undefined;
      const location = found ? user.location : undefined;

      for (const tagged of card.querySelectorAll<HTMLElement>(TAGGED)) {
        if (tagged !== row || !line) delete tagged.dataset.elevenAccount;
        if (tagged !== row || !location) delete tagged.dataset.elevenLocation;
      }
      if (row && line && row.dataset.elevenAccount !== line) row.dataset.elevenAccount = line;
      if (row && location && row.dataset.elevenLocation !== location) {
        row.dataset.elevenLocation = location;
      }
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
      for (const row of document.querySelectorAll<HTMLElement>(TAGGED)) {
        delete row.dataset.elevenAccount;
        delete row.dataset.elevenLocation;
      }
    };
  },
});
