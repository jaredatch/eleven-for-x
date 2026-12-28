import { registerJudge, release, releaseAll, treat } from '../../core/collapse.ts';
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

/** How long a remembered caret click stays eligible when no button carries aria-expanded="true". */
const PRESS_WINDOW_MS = 500;

const ROOT_ATTRS = new Set(['role', 'class', 'tabindex', 'style', 'dir']);
const SVG_ATTRS = new Set(['viewBox', 'class', 'style', 'aria-hidden']);
const CHILD_ATTRS = new Set(['class', 'style', 'dir']);

const hasPostRules = () => Object.values(getPeople()).some((person) => Boolean(person.posts));

/**
 * The post's author is never quieted on their own profile, on the post a page is about, on the
 * reader's own account, in bookmarks, or on an ad.
 */
function exempt(tweet: TweetMeta, route: Route | undefined, viewer: string): boolean {
  const handle = tweet.handle.toLowerCase();
  return (
    Boolean(tweet.promoted) ||
    handle === viewer ||
    route?.name === 'bookmarks' ||
    (route?.name === 'status' && route.id === tweet.id) ||
    (route?.name === 'profile' && route.user?.toLowerCase() === handle)
  );
}

const statusIdOf = (link: Element | null) =>
  link?.getAttribute('href')?.match(/\/status\/(\d+)/)?.[1];

/**
 * The outer post's id from an old-client `article[data-testid="tweet"]`, never a quoted post's.
 * On a focal post (`tabindex="-1"`), X draws any quoted post before the focal post's own
 * timestamp line, so `tweetIdOf` would pick the quoted post's timestamp if it has one.
 */
function outerPostId(article: Element, route?: Route): string | undefined {
  const ownTime = [...article.querySelectorAll('a[href*="/status/"] time')]
    .map((time) => time.closest('a'))
    .filter((a): a is HTMLAnchorElement => Boolean(a && !a.closest('[role="link"]')));

  if (article.matches(`${sel.tweet}[tabindex="-1"]`)) {
    const ownPage = statusIdOf(article.querySelector('a[href$="/analytics"], a[href$="/quotes"]'));
    if (ownPage) return ownPage;
    const ids = ownTime.map(statusIdOf).filter((id): id is string => Boolean(id));
    if (route?.name === 'status' && route.id && ids.includes(route.id)) return route.id;
    if (ids.length) return ids.at(-1);
    return route?.name === 'status' ? route.id : undefined;
  }

  return statusIdOf(ownTime[0] ?? null);
}

/** Whether a menu row is a plain, enabled, unselected item safe to clone as a template. */
function isPlainTemplate(item: Element): boolean {
  if (
    item.getAttribute('aria-disabled') === 'true' ||
    item.getAttribute('aria-selected') === 'true' ||
    item.getAttribute('aria-checked') === 'true'
  ) {
    return false;
  }
  const text = item.querySelector('span');
  return item.querySelectorAll('path').length === 1 && !!text && !text.children.length;
}

function keepOnly(el: Element, allowed: ReadonlySet<string>) {
  for (const { name } of [...el.attributes]) {
    if (!allowed.has(name)) el.removeAttribute(name);
  }
}

/** A copy of one of X's rows with Eleven's icon and label, or nothing if rows have changed. */
function buildRow(template: Element, label: string): HTMLElement | undefined {
  if (!isPlainTemplate(template)) return undefined;
  const item = template.cloneNode(true) as HTMLElement;
  const paths = item.querySelectorAll('path');
  const text = item.querySelector('span');
  if (paths.length !== 1 || !paths[0] || !text || text.children.length) return undefined;

  keepOnly(item, ROOT_ATTRS);
  item.setAttribute('role', 'menuitem');
  if (!item.hasAttribute('tabindex')) item.setAttribute('tabindex', '0');
  item.setAttribute('data-eleven-people', 'rules');

  for (const el of item.querySelectorAll('*')) {
    const tag = el.tagName.toLowerCase();
    if (tag === 'svg') {
      keepOnly(el, SVG_ATTRS);
      el.setAttribute('aria-hidden', 'true');
    } else if (tag === 'path') {
      for (const { name } of [...el.attributes]) el.removeAttribute(name);
    } else {
      keepOnly(el, CHILD_ATTRS);
    }
  }

  paths[0].setAttribute('d', PERSON_ICON);
  paths[0].setAttribute('fill', 'none');
  paths[0].setAttribute('stroke', 'currentColor');
  paths[0].setAttribute('stroke-width', '2');
  paths[0].setAttribute('stroke-linecap', 'round');
  paths[0].setAttribute('stroke-linejoin', 'round');
  text.textContent = label;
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

    const postIdOf = (el: HTMLElement): string | undefined => {
      if (page.client === 'old') {
        const article = el.querySelector(sel.tweet);
        return article ? outerPostId(article, route) : undefined;
      }
      return page.idOf(el);
    };

    /** The post a ⋯ menu button belongs to; nothing for any other button. */
    const menuPost = (button: Element | null | undefined): string | undefined => {
      if (!button?.matches('[data-testid="caret"]')) return undefined;
      // The post itself: an article's page wraps its upper buttons in an `article` of their own.
      const article = button.closest(sel.tweet);
      return article ? outerPostId(article, route) : undefined;
    };

    /** The post and treatment when this feature folds `id` on the current page. */
    const verdict = (
      id: string | undefined,
    ): { tweet: TweetMeta; treatment: PostTreatment } | undefined => {
      // Unknown is never a reason to fold: wait until X's menu tells us who the reader is, so
      // the reader's own posts are never quieted before the exemption can run.
      const me = viewer();
      const tweet = id ? getTweet(id) : undefined;
      const treatment = tweet ? getPeople()[tweet.authorId]?.posts : undefined;
      if (!me || !tweet || !treatment || !allowed(route) || exempt(tweet, route, me)) {
        return undefined;
      }
      return { tweet, treatment };
    };

    const check = (el: HTMLElement) => {
      const id = postIdOf(el);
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
    const lifted = new Set<HTMLElement>();
    let pressed: { button: HTMLElement; at: number } | undefined;

    if (page.client === 'old') {
      // Remember the last caret clicked only as a fallback when no button carries aria-expanded.
      document.addEventListener(
        'click',
        (event) => {
          const button = (event.target as Element | null)?.closest?.<HTMLElement>(sel.menuButton);
          pressed = button && menuPost(button) ? { button, at: performance.now() } : undefined;
        },
        { capture: true, signal: ctx.signal },
      );

      /** Picks the post caret that opened the mounted dropdown, preferring aria-expanded="true". */
      const activeCaret = (
        remembered: { button: HTMLElement; at: number } | undefined,
      ): HTMLElement | undefined => {
        const fresh =
          remembered &&
          performance.now() - remembered.at < PRESS_WINDOW_MS &&
          remembered.button.isConnected
            ? remembered.button
            : undefined;
        const expanded = [
          ...document.querySelectorAll<HTMLElement>(`${sel.menuButton}[aria-expanded="true"]`),
        ];
        if (expanded.length === 1) {
          const [only] = expanded;
          return only && menuPost(only) ? only : undefined;
        }
        if (expanded.length > 1) {
          return fresh && expanded.includes(fresh) && menuPost(fresh) ? fresh : undefined;
        }
        // No button marked expanded: accept the remembered click only if it isn't explicitly
        // collapsed (aria-expanded="false") and hasn't gone stale.
        if (fresh && fresh.getAttribute('aria-expanded') !== 'false' && menuPost(fresh)) {
          return fresh;
        }
        return undefined;
      };

      // X places a menu, a moment after drawing it, for the rows it had; with one more it can run
      // off the window. Lifted by just enough, whenever X moves it. One observer for every menu,
      // which doesn't keep a closed menu alive.
      const lifts = new WeakMap<HTMLElement, number>();
      const keepInView = (menu: HTMLElement) => {
        if (ctx.signal.aborted || !menu.isConnected) return;
        const dropdown = menu.querySelector(sel.dropdown);
        if (!dropdown) return;
        const lift = lifts.get(menu) ?? 0;
        const { top, height } = menu.getBoundingClientRect();
        const bottom = top + Math.max(height, dropdown.scrollHeight);
        const over = Math.min(bottom + lift - (window.innerHeight - 8), top + lift - 8);
        const next = Math.max(0, Math.round(over));
        if (next === lift) return;
        lifts.set(menu, next);
        if (next) {
          for (const el of lifted) if (!el.isConnected) lifted.delete(el);
          lifted.add(menu);
          menu.style.transform = `translateY(${-next}px)`;
        } else {
          lifted.delete(menu);
          menu.style.transform = '';
        }
      };
      placed = new MutationObserver((mutations) => {
        for (const { target } of mutations) keepInView(target as HTMLElement);
      });
      ctx.signal.addEventListener('abort', () => placed?.disconnect());

      ctx.watch(sel.dropdown, (dropdown) => {
        const caret = activeCaret(pressed);
        pressed = undefined;
        const id = caret ? menuPost(caret) : undefined;
        const me = viewer();
        if (!id || !me || dropdown.querySelector('[data-eleven-people]')) return;
        const tweet = getTweet(id);
        if (
          !tweet ||
          tweet.promoted ||
          !/^\d+$/.test(tweet.authorId) ||
          tweet.handle.toLowerCase() === me
        ) {
          return;
        }
        // A plain, enabled row to copy: one icon and a label.
        const template = [...dropdown.querySelectorAll(':scope > div[role="menuitem"]')].find(
          isPlainTemplate,
        );
        if (!template) return;

        const item = buildRow(template, `Rules for @${tweet.handle}`);
        if (!item) return;

        const target = { id: tweet.authorId, handle: tweet.handle };
        const openAt = (at: { x: number; y: number }, fromKeyboard: boolean) => {
          const menu = dropdown.closest('[role="menu"]');
          if (menu) closeXMenu(menu);
          openPersonMenu(target, at, {
            focus: fromKeyboard,
            returnFocusTo: fromKeyboard ? caret : undefined,
          });
        };
        const boxPoint = () => {
          const rect = item.getBoundingClientRect();
          return { x: rect.right, y: rect.top };
        };
        item.addEventListener('click', (event) => {
          event.preventDefault();
          event.stopPropagation();
          const keyboardClick = event.detail === 0 && !event.clientX && !event.clientY;
          const at =
            !keyboardClick && (event.clientX || event.clientY)
              ? { x: event.clientX, y: event.clientY }
              : boxPoint();
          openAt(at, keyboardClick);
        });
        item.addEventListener('keydown', (event) => {
          if (event.key !== 'Enter' && event.key !== ' ') return;
          event.preventDefault();
          event.stopPropagation();
          openAt(boxPoint(), true);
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
        queueMicrotask(() => {
          if (!ctx.signal.aborted && menu.isConnected) keepInView(menu);
        });
      });
    }

    ctx.onRoute((next) => {
      route = next;
      pressed = undefined;
      closeMenu();
      checkAll();
    });
    ctx.onData(checkAll);
    ctx.watch(page.post, check);
    const stopListening = onPeopleChanged(checkAll);
    return () => {
      setPeopleOn(false);
      placed?.disconnect();
      for (const menu of lifted) {
        if (menu.isConnected) menu.style.transform = '';
      }
      lifted.clear();
      stopJudging();
      stopListening();
      closeMenu();
      releaseAll('people');
      for (const row of document.querySelectorAll('[data-eleven-people]')) row.remove();
    };
  },
});
