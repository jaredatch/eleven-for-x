import { archiveUrl, getServices, onServicesChanged } from '../../core/archives.ts';
import { h } from '../../core/dom.ts';
import { defineFeature } from '../../core/feature.ts';
import { cardLink, type TweetCard } from '../../core/tweets.ts';
import { closeMenu, openMenu } from '../../ui/menu.ts';
import { sel } from '../../x/selectors.ts';
import { isNewsSite } from './sites.ts';

/** Query parameters that only track where a click came from. */
const TRACKING = /^(utm_\w+|fbclid|gclid|dclid|msclkid|mc_[ce]id|igshid|smid|smtyp|ref_src)$/;

/**
 * The link to look up for a card, or undefined when the card gets no "View Archived". Archives
 * file a page under its exact address, so what only tracks the click is dropped: on a news site
 * that is everything after the path; elsewhere the query can be the page itself (`?v=…`), so
 * only known tracking parameters go.
 */
export function archiveTarget(card: TweetCard, sites: 'news' | 'all'): string | undefined {
  if (!URL.canParse(card.url)) return undefined;
  const url = new URL(card.url);
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return undefined;
  // X names the site a short link (nyti.ms/…) ends up on; the link itself stays short.
  const host = card.domain ?? url.hostname;
  const news = isNewsSite(host);
  if (!news && sites === 'news') return undefined;
  // Posts on X itself are never behind anything an archive would help with.
  if (/(^|\.)(x|twitter)\.com$/.test(host)) return undefined;

  // Split by hand: in a Firefox content script, URLSearchParams can't be iterated.
  const kept = url.search
    .slice(1)
    .split('&')
    .filter((pair) => pair && !news && !TRACKING.test(pair.split('=')[0] ?? ''));
  url.search = kept.join('&');
  url.hash = '';
  return url.href;
}

export default defineFeature({
  id: 'archive',
  name: 'Archived links',
  description:
    'Adds “View Archived” under link cards, to open a saved copy of the article on a web archive.',
  default: true,
  keywords: ['archive', 'wayback', 'saved copy', 'news', 'articles', 'links', 'cards'],
  options: {
    sites: {
      type: 'choice',
      default: 'news',
      label: 'Show on',
      choices: [
        { value: 'news', label: 'News sites' },
        { value: 'all', label: 'All links' },
      ],
    },
  },
  run(ctx) {
    const check = (card: HTMLElement) => {
      // The card's box clips what is in it, so the line goes on the embed around it: the card,
      // then X's "From site" line.
      const embed = card.parentElement;
      if (!embed) return;
      const tco = card.querySelector('a[href^="https://t.co/"]')?.getAttribute('href');
      const link = tco ? cardLink(tco.split('?')[0] ?? tco) : undefined;
      const target = link && getServices().length ? archiveTarget(link, ctx.options.sites) : '';
      // The line itself is the embed's ::after (style.css): nothing is inserted into X's markup.
      if (!target) delete embed.dataset.elevenArchive;
      else if (embed.dataset.elevenArchive !== target) embed.dataset.elevenArchive = target;
    };
    const checkAll = () => {
      for (const card of document.querySelectorAll<HTMLElement>(sel.card)) check(card);
    };

    // A click on the ::after lands on the embed itself, below the card. Everything else in the
    // embed is X's own and takes its own clicks.
    document.addEventListener(
      'click',
      (event) => {
        const embed = event.target as HTMLElement | null;
        const target = embed?.dataset?.elevenArchive;
        const card = embed?.querySelector(`:scope > ${sel.card}`);
        if (!target || !card || event.clientY < card.getBoundingClientRect().bottom) return;
        event.preventDefault();
        event.stopPropagation();

        const services = getServices();
        const [only] = services;
        if (!only) return;
        if (services.length === 1) {
          window.open(archiveUrl(only, target), '_blank', 'noopener,noreferrer');
          return;
        }
        openMenu(
          'View archived',
          { x: event.clientX, y: event.clientY },
          services.map((service) =>
            h(
              'a',
              {
                href: archiveUrl(service, target),
                target: '_blank',
                rel: 'noopener noreferrer',
                onclick: closeMenu,
              },
              service.name,
            ),
          ),
          true,
        );
      },
      { capture: true, signal: ctx.signal },
    );

    ctx.onRoute(closeMenu);
    ctx.onData(checkAll);
    ctx.watch(sel.card, check);
    const stopListening = onServicesChanged(checkAll);
    return () => {
      stopListening();
      closeMenu();
      for (const embed of document.querySelectorAll<HTMLElement>('[data-eleven-archive]')) {
        delete embed.dataset.elevenArchive;
      }
    };
  },
});
