import { ask, events, type MarkdownAsk } from '../../core/bridge.ts';
import { skippedReplies } from '../../core/collapse.ts';
import { tweetIdOf } from '../../core/dom.ts';
import { defineFeature } from '../../core/feature.ts';
import type { MarkdownKind } from '../../core/markdown.ts';
import { parseRoute } from '../../core/route.ts';
import type { MarkdownAnswer } from '../../page/posts.ts';
import { toast } from '../../ui/toast.ts';
import { fitMenu } from '../../x/dropdown.ts';
import { SHARE_ICON, sel } from '../../x/selectors.ts';

// Eleven's own icons, drawn as outlines on X's 24px grid.
const COPY_ICON =
  'M9.5 8h9A1.5 1.5 0 0 1 20 9.5v10a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 8 19.5v-10A1.5 1.5 0 0 1 9.5 8zM16 4.5A1.5 1.5 0 0 0 14.5 3h-9A1.5 1.5 0 0 0 4 4.5v10A1.5 1.5 0 0 0 5.5 16';
const SAVE_ICON =
  'M12 3v12.5M7 11l5 5 5-5M4 17v2.5A1.5 1.5 0 0 0 5.5 21h13a1.5 1.5 0 0 0 1.5-1.5V17';

const NOUN: Record<MarkdownKind, string> = { post: '', thread: 'thread ', article: '' };
const DONE: Record<MarkdownKind, string> = { post: 'Post', thread: 'Thread', article: 'Article' };

/** The post a Share button belongs to; nothing for any other button. */
function sharedPost(button: Element | null | undefined): string | undefined {
  if (!button?.querySelector('path')?.getAttribute('d')?.startsWith(SHARE_ICON)) return undefined;
  // The post itself: an article's page wraps its upper buttons in an `article` of their own.
  const article = button.closest(sel.tweet);
  return article ? tweetIdOf(article) : undefined;
}

type MarkdownAction = 'copy' | 'save' | 'copy-replies' | 'save-replies';

/** A copy of one of X's rows with another icon and label, or nothing if rows have changed. */
function row(
  template: Element,
  icon: string,
  label: string,
  how: MarkdownAction,
): HTMLElement | undefined {
  const item = template.cloneNode(true) as HTMLElement;
  const paths = item.querySelectorAll('path');
  const text = item.querySelector('span');
  if (paths.length !== 1 || !paths[0] || !text || text.children.length) return undefined;
  paths[0].setAttribute('d', icon);
  paths[0].setAttribute('fill', 'none');
  paths[0].setAttribute('stroke', 'currentColor');
  paths[0].setAttribute('stroke-width', '2');
  paths[0].setAttribute('stroke-linecap', 'round');
  paths[0].setAttribute('stroke-linejoin', 'round');
  text.textContent = label;
  item.removeAttribute('data-testid');
  // The copied row may be one the reader hid from this menu (features/post-menus).
  item.removeAttribute('data-eleven-menu-hidden');
  // Which of the two it is, for the reader's own order of the menu.
  item.setAttribute('data-eleven-markdown', how);
  return item;
}

/** Closes X's open menu the way the Escape key does. */
function closeMenu(menu: Element) {
  menu.dispatchEvent(new KeyboardEvent('keyup', { key: 'Escape', code: 'Escape', bubbles: true }));
}

function save(name: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/markdown;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export default defineFeature({
  id: 'markdown',
  name: 'Copy as Markdown',
  description:
    'Adds Copy and Save as Markdown to a post’s Share menu: the post, its thread or article, and on a post’s own page, the loaded replies too.',
  default: true,
  keywords: [
    'share',
    'export',
    'thread',
    'article',
    'replies',
    'clipboard',
    'download',
    'md',
    'notes',
  ],
  page: () => ({ markdown: true }),
  run(ctx) {
    // Which menu opens is known from the button that was pressed.
    let pressed: string | undefined;
    document.addEventListener(
      'click',
      (event) => {
        const button = (event.target as Element | null)?.closest?.(sel.menuButton);
        pressed = sharedPost(button);
      },
      { capture: true, signal: ctx.signal },
    );

    // X places a menu, a moment after drawing it, for the rows it had; with two more it can run
    // off the window. Lifted by just enough, whenever X moves it. One observer for every menu,
    // which doesn't keep a closed menu alive.
    const lifts = new WeakMap<HTMLElement, number>();
    const keepInView = (menu: HTMLElement) => {
      const dropdown = menu.querySelector(sel.dropdown);
      if (!dropdown) return;
      const lift = lifts.get(menu) ?? 0;
      // The menu opens from nothing, so its rows give the height it will reach.
      const { top, height } = menu.getBoundingClientRect();
      const bottom = top + Math.max(height, dropdown.scrollHeight);
      const over = Math.min(bottom + lift - (window.innerHeight - 8), top + lift - 8);
      const next = Math.max(0, Math.round(over));
      if (next === lift) return;
      lifts.set(menu, next);
      menu.style.transform = next ? `translateY(${-next}px)` : '';
    };
    const placed = new MutationObserver((mutations) => {
      for (const { target } of mutations) keepInView(target as HTMLElement);
    });
    ctx.signal.addEventListener('abort', () => placed.disconnect());

    ctx.watch(sel.dropdown, (dropdown) => {
      const id =
        pressed ??
        sharedPost(document.querySelector(`article ${sel.menuButton}[aria-expanded="true"]`));
      pressed = undefined;
      // A plain row to copy: one icon and a label. Some rows are links or have a two-part icon.
      const template = [...dropdown.querySelectorAll(':scope > div[role="menuitem"]')].find(
        (item) => item.querySelectorAll('path').length === 1,
      );
      if (!id || !template) return;
      const route = parseRoute(location.pathname);
      const focal = route.name === 'status' && route.id ? route.id : undefined;
      const question = (build: boolean): MarkdownAsk => ({
        id,
        build,
        ...(focal ? { focal } : {}),
      });
      const answer = (build: boolean, extra?: Pick<MarkdownAsk, 'replies' | 'skip'>) =>
        ask<MarkdownAnswer>(events.markdownAsk, events.markdownAnswer, {
          ...question(build),
          ...extra,
        });
      const known = answer(false);
      if (!known) return; // Loaded before the feature was on; a reload brings it.

      const act = (how: MarkdownAction) => async () => {
        const copy = how === 'copy' || how === 'copy-replies';
        const withReplies = how === 'copy-replies' || how === 'save-replies';
        const menu = dropdown.closest('[role="menu"]');
        let closed = false;
        const close = () => {
          if (closed || !menu) return;
          closed = true;
          closeMenu(menu);
        };
        try {
          let built: MarkdownAnswer | undefined;
          if (withReplies) {
            const latest = answer(false);
            const skip = latest?.replies ? skippedReplies(latest.replies, focal) : [];
            built = answer(true, { replies: true, skip });
          } else {
            built = answer(true);
          }
          close();
          if (!built?.markdown) return;
          if (copy) await navigator.clipboard.writeText(built.markdown);
          else save(built.fileName ?? 'post.md', built.markdown);
          const n = built.replyCount ?? 0;
          const withPart = withReplies && n > 0 ? ` and ${n} ${n === 1 ? 'reply' : 'replies'}` : '';
          const done = `${DONE[built.kind]}${withPart} ${copy ? 'copied' : 'saved'} as Markdown`;
          toast(built.partial ? `${done}. ${built.partial}` : done);
        } catch (error) {
          close();
          console.error('[eleven]', error);
          toast(copy ? 'Couldn’t copy the Markdown' : 'Couldn’t save the Markdown');
        }
      };

      const noun = NOUN[known.kind];
      const rows: [string, string, MarkdownAction][] = [
        [COPY_ICON, `Copy ${noun}as Markdown`, 'copy'],
        [SAVE_ICON, `Save ${noun}as Markdown`, 'save'],
      ];
      if (id === focal && known.replies?.length) {
        try {
          const skip = new Set(skippedReplies(known.replies, focal));
          if (known.replies.some(([top]) => top !== undefined && !skip.has(top))) {
            rows.push(
              [COPY_ICON, 'Copy with replies as Markdown', 'copy-replies'],
              [SAVE_ICON, 'Save with replies as Markdown', 'save-replies'],
            );
          }
        } catch (error) {
          console.error('[eleven]', error);
        }
      }
      for (const [icon, label, how] of rows) {
        const item = row(template, icon, label, how);
        if (!item) return;
        const run = act(how);
        item.addEventListener('click', run);
        item.addEventListener('keydown', (event) => {
          if (event.key !== 'Enter' && event.key !== ' ') return;
          event.preventDefault();
          run();
        });
        // After X's own rows, in the list X made: there is no way to add a row from outside it.
        dropdown.append(item);
      }

      // X opens the menu to the height it had before these rows.
      fitMenu(dropdown);

      const menu = dropdown.closest<HTMLElement>('[role="menu"]');
      if (!menu) return;
      placed.observe(menu, { attributes: true, attributeFilter: ['style'] });
      keepInView(menu);
      // post-menus runs right after this and may hide rows; re-check once it has finished.
      queueMicrotask(() => keepInView(menu));
    });
  },
});
