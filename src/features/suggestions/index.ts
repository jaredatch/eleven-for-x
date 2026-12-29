import { defineFeature } from '../../core/feature.ts';
import { isPostPage, isPostTimeline, type Route } from '../../core/route.ts';
import { sel } from '../../x/selectors.ts';

export type SuggestionMode = 'module' | 'discover';

export function suggestionMode(route: Route): SuggestionMode | undefined {
  if (isPostPage(route)) return 'discover';
  if (isPostTimeline(route)) return 'module';
  return undefined;
}

/**
 * X injects modules into timelines as a heading cell followed by non-post cells (Who to follow,
 * Topics…). On a post's page, a heading after the replies starts "Discover more", where
 * everything below is recommendations.
 */
export function classify(
  cell: HTMLElement,
  mode: SuggestionMode | undefined,
): SuggestionMode | undefined {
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
    let mode: SuggestionMode | undefined;
    const reclassifyAll = () => {
      clearAll();
      if (!mode) return;
      for (const cell of document.querySelectorAll<HTMLElement>(sel.cell)) {
        classify(cell, mode);
      }
    };

    ctx.onRoute((route) => {
      mode = suggestionMode(route);
      reclassifyAll();
    });
    ctx.watch(sel.cell, (cell) => {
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
