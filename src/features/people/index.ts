import { registerJudge, release, releaseAll, treat } from '../../core/collapse.ts';
import { tweetIdOf } from '../../core/dom.ts';
import { defineFeature } from '../../core/feature.ts';
import { getPeople, onPeopleChanged, type PostTreatment } from '../../core/people.ts';
import type { Route } from '../../core/route.ts';
import { filteredNote } from '../../core/stats.ts';
import { getTweet, type TweetMeta } from '../../core/tweets.ts';
import { closeMenu } from '../../ui/menu.ts';
import { fitMenu } from '../../x/dropdown.ts';
import { xPage } from '../../x/page.ts';
import { sel } from '../../x/selectors.ts';
import { filterable, followViewer } from '../../x/surface.ts';
import { openPersonMenu, setPeopleOn } from './menu.ts';

// Eleven's own icon, drawn as an outline on X's 24px grid: a person beside two rule lines.
const PERSON_ICON =
  'M9.5 4a3.5 3.5 0 1 0 0 7a3.5 3.5 0 1 0 0-7M3.5 20c0-3.2 2.7-5.5 6-5.5s6 2.3 6 5.5M17 9h4M17 13h4';

const hasPostRules = () => Object.values(getPeople()).some((person) => Boolean(person.posts));

/**
 * The post's author is never quieted on their own profile, on the post a page is about, on the
 * reader's own account, in bookmarks, or on an ad.
 */
function exempt(tweet: TweetMeta, route: Route | undefined, viewer?: string): boolean {
  const handle = tweet.handle.toLowerCase();
  return (
    Boolean(tweet.promoted) ||
    handle === viewer ||
    route?.name === 'bookmarks' ||
    (route?.name === 'status' && route.id === tweet.id) ||
    (route?.name === 'profile' && route.user?.toLowerCase() === handle)
  );
}

/** The post a ⋯ menu button belongs to; nothing for any other button. */
function menuPost(button: Element | null | undefined): string | undefined {
  if (!button?.matches('[data-testid="caret"]')) return undefined;
  // The post itself: an article's page wraps its upper buttons in an `article` of their own.
  const article = button.closest(sel.tweet);
  return article ? tweetIdOf(article) : undefined;
}

/** A copy of one of X's rows with Eleven's icon and label, or nothing if rows have changed. */
function buildRow(template: Element, label: string): HTMLElement | undefined {
  const item = template.cloneNode(true) as HTMLElement;
  const paths = item.querySelectorAll('path');
  const text = item.querySelector('span');
  if (paths.length !== 1 || !paths[0] || !text || text.children.length) return undefined;
  paths[0].setAttribute('d', PERSON_ICON);
  paths[0].setAttribute('fill', 'none');
  paths[0].setAttribute('stroke', 'currentColor');
  paths[0].setAttribute('stroke-width', '2');
  paths[0].setAttribute('stroke-linecap', 'round');
  paths[0].setAttribute('stroke-linejoin', 'round');
  text.textContent = label;
  item.removeAttribute('data-testid');
  item.removeAttribute('aria-label');
  // The copied row may be one the reader hid from this menu (features/post-menus).
  item.removeAttribute('data-eleven-menu-hidden');
  item.setAttribute('data-eleven-people', 'rules');
  return item;
}

/** Closes X's open menu the way the Escape key does. */
function closeXMenu(menu: Element) {
  menu.dispatchEvent(new KeyboardEvent('keyup', { key: 'Escape', code: 'Escape', bubbles: true }));
}

export default defineFeature({
  id: 'people',
  name: 'Rules for one person',
  description:
    'Quiet an account’s posts wherever posts are filtered, and add “Rules for @handle” to a post’s ⋯ menu.',
  default: true,
  newClient: true,
  keywords: ['person', 'account', 'quiet', 'mute', 'posts', 'reposts', 'quotes', 'rules', 'filter'],
  // Collapsed or hidden posts shorten timelines, replies and search, so X's infinite scroll is
  // paced on all three — only while at least one account has a posts rule.
  page: () => ({
    pace: hasPostRules() ? ['timeline', 'replies', 'search'] : [],
  }),
  note: filteredNote('people', ['post', 'posts']),
  run(ctx) {
    setPeopleOn(true);
    const page = xPage();
    let route: Route | undefined;

    /** The post and treatment when this feature folds `id` on the current page. */
    const verdict = (
      id: string | undefined,
    ): { tweet: TweetMeta; treatment: PostTreatment } | undefined => {
      const tweet = id ? getTweet(id) : undefined;
      const treatment = tweet ? getPeople()[tweet.authorId]?.posts : undefined;
      if (!tweet || !treatment || !allowed(route) || exempt(tweet, route, viewer())) {
        return undefined;
      }
      return { tweet, treatment };
    };

    const check = (el: HTMLElement) => {
      const id = page.idOf(el);
      const hit = verdict(id);
      if (!id || !hit) return release(el, 'people');
      treat(el, 'people', hit.treatment, `@${hit.tweet.handle} · quieted · show`, id);
    };
    const checkAll = () => {
      for (const el of document.querySelectorAll<HTMLElement>(page.post)) check(el);
    };
    const allowed = filterable(ctx, checkAll);
    const viewer = followViewer(ctx, checkAll);
    const stopJudging = registerJudge('people', (id) => Boolean(verdict(id)));
    ctx.signal.addEventListener('abort', stopJudging, { once: true });

    let placed: MutationObserver | undefined;
    if (page.client === 'old') {
      // Which menu opens is known from the button that was pressed.
      let pressed: string | undefined;
      document.addEventListener(
        'click',
        (event) => {
          const button = (event.target as Element | null)?.closest?.(sel.menuButton);
          pressed = menuPost(button);
        },
        { capture: true, signal: ctx.signal },
      );

      // X places a menu, a moment after drawing it, for the rows it had; with one more it can run
      // off the window. Lifted by just enough, whenever X moves it. One observer for every menu,
      // which doesn't keep a closed menu alive.
      const lifts = new WeakMap<HTMLElement, number>();
      const keepInView = (menu: HTMLElement) => {
        const dropdown = menu.querySelector(sel.dropdown);
        if (!dropdown) return;
        const lift = lifts.get(menu) ?? 0;
        const { top, height } = menu.getBoundingClientRect();
        const bottom = top + Math.max(height, dropdown.scrollHeight);
        const over = Math.min(bottom + lift - (window.innerHeight - 8), top + lift - 8);
        const next = Math.max(0, Math.round(over));
        if (next === lift) return;
        lifts.set(menu, next);
        menu.style.transform = next ? `translateY(${-next}px)` : '';
      };
      placed = new MutationObserver((mutations) => {
        for (const { target } of mutations) keepInView(target as HTMLElement);
      });
      ctx.signal.addEventListener('abort', () => placed?.disconnect());

      ctx.watch(sel.dropdown, (dropdown) => {
        const id =
          pressed ??
          menuPost(document.querySelector(`${sel.tweet} ${sel.menuButton}[aria-expanded="true"]`));
        pressed = undefined;
        if (!id || dropdown.querySelector('[data-eleven-people]')) return;
        const tweet = getTweet(id);
        if (
          !tweet ||
          tweet.promoted ||
          !/^\d+$/.test(tweet.authorId) ||
          tweet.handle.toLowerCase() === viewer() ||
          dropdown.querySelector('[data-testid="pin"], [data-testid="highlight"]')
        ) {
          return;
        }
        // A plain row to copy: one icon and a label. Some rows are links or have a two-part icon.
        const template = [...dropdown.querySelectorAll(':scope > div[role="menuitem"]')].find(
          (item) => {
            const text = item.querySelector('span');
            return item.querySelectorAll('path').length === 1 && !!text && !text.children.length;
          },
        );
        if (!template) return;

        const item = buildRow(template, `Rules for @${tweet.handle}`);
        if (!item) return;

        const target = { id: tweet.authorId, handle: tweet.handle };
        const openAt = (at: { x: number; y: number }) => {
          const menu = dropdown.closest('[role="menu"]');
          if (menu) closeXMenu(menu);
          openPersonMenu(target, at);
        };
        const boxPoint = () => {
          const rect = item.getBoundingClientRect();
          return { x: rect.right, y: rect.top };
        };
        item.addEventListener('click', (event) => {
          event.preventDefault();
          event.stopPropagation();
          const at =
            event.clientX || event.clientY ? { x: event.clientX, y: event.clientY } : boxPoint();
          openAt(at);
        });
        item.addEventListener('keydown', (event) => {
          if (event.key !== 'Enter' && event.key !== ' ') return;
          event.preventDefault();
          event.stopPropagation();
          openAt(boxPoint());
        });

        // After X's own rows, in the list X made: there is no way to add a row from outside it.
        dropdown.append(item);
        // X opens the menu to the height it had before this row.
        fitMenu(dropdown);

        const menu = dropdown.closest<HTMLElement>('[role="menu"]');
        if (!menu) return;
        placed?.observe(menu, { attributes: true, attributeFilter: ['style'] });
        keepInView(menu);
        // post-menus runs right after this and may hide rows; re-check once it has finished.
        queueMicrotask(() => keepInView(menu));
      });
    }

    ctx.onRoute((next) => {
      route = next;
      closeMenu();
      checkAll();
    });
    ctx.onData(checkAll);
    ctx.watch(page.post, check);
    const stopListening = onPeopleChanged(checkAll);
    return () => {
      setPeopleOn(false);
      placed?.disconnect();
      stopJudging();
      stopListening();
      closeMenu();
      releaseAll('people');
      for (const row of document.querySelectorAll('[data-eleven-people]')) row.remove();
    };
  },
});
