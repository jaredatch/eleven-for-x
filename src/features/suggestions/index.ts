import { defineFeature } from '../../core/feature.ts';
import { isPostPage, isPostTimeline, parseRoute, type Route } from '../../core/route.ts';
import { sel } from '../../x/selectors.ts';

type SuggestionMode = 'module' | 'discover';

/**
 * How a page's timeline is read: for modules among posts, for "Discover more" under replies, or
 * not at all. Pages that list something other than posts (someone's Lists, followers, search
 * results) have headings and rows of their own, which are the page and not suggestions.
 */
function suggestionMode(route: Route): SuggestionMode | undefined {
  if (isPostPage(route)) return 'discover';
  if (isPostTimeline(route)) return 'module';
  return undefined;
}

/**
 * X injects modules into timelines as a heading cell followed by non-post cells (Who to follow,
 * Topics…). On a post's page, a heading after the replies starts "Discover more", where
 * everything below is recommendations.
 */
function classify(cell: HTMLElement, mode: SuggestionMode | undefined) {
  if (!mode) {
    delete cell.dataset.elevenSuggestion;
    return undefined;
  }
  const previous = cell.previousElementSibling as HTMLElement | null;
  const inherited = previous?.dataset.elevenSuggestion;
  const hasPost = cell.querySelector(sel.tweet) !== null;
  const isHeading = !hasPost && cell.querySelector('h2') !== null;

  let kind: SuggestionMode | undefined;
  if (mode === 'discover') {
    if (inherited === 'discover' || isHeading) kind = 'discover';
  } else if (isHeading || (inherited === 'module' && !hasPost)) {
    kind = 'module';
  }

  if (kind) cell.dataset.elevenSuggestion = kind;
  else delete cell.dataset.elevenSuggestion;
  return kind;
}

function clearAll() {
  for (const el of document.querySelectorAll<HTMLElement>('[data-eleven-suggestion]')) {
    delete el.dataset.elevenSuggestion;
  }
}

export default defineFeature({
  id: 'suggestions',
  name: 'Suggestions',
  description: 'Recommended accounts, topics and news that X mixes into the page.',
  default: 'options',
  keywords: [
    'who to follow',
    'trends',
    "what's happening",
    'news',
    'discover more',
    'sidebar',
    'live on x',
    'sports',
    'scores',
  ],
  options: {
    timeline: { type: 'toggle', default: true, label: 'Who to follow and prompts in timelines' },
    discover: {
      type: 'toggle',
      default: true,
      label: '“Discover more” under the replies',
      description: 'Recommended posts below a post’s replies.',
    },
    whoToFollow: { type: 'toggle', default: true, label: 'Who to follow' },
    trends: { type: 'toggle', default: false, label: 'What’s happening' },
    news: { type: 'toggle', default: false, label: 'Today’s News' },
    live: { type: 'toggle', default: true, label: 'Live on X and sports scores' },
  },
  run(ctx) {
    // A timeline keeps the mode of the page it was first seen on. X changes the address when a
    // photo or the post box opens over a page whose timeline stays where it is, and that
    // timeline's cells, the ones still to come included, must go on being read the same way.
    const modes = new WeakMap<Element, SuggestionMode | undefined>();
    const modeOf = (cell: HTMLElement) => {
      const timeline = cell.parentElement;
      if (!timeline) return undefined;
      if (!modes.has(timeline)) {
        modes.set(timeline, suggestionMode(parseRoute(location.pathname)));
      }
      return modes.get(timeline);
    };

    ctx.watch(sel.cell, (cell) => {
      const mode = modeOf(cell);
      // A cell can arrive before or after its neighbors, so settle the ones after it too.
      let next: HTMLElement | null = cell;
      while (next) {
        const before = next.dataset.elevenSuggestion;
        const after = classify(next, mode);
        if (next !== cell && before === after) break;
        next = next.nextElementSibling as HTMLElement | null;
      }
    });
    return clearAll;
  },
});
