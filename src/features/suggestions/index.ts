import { defineFeature } from '../../core/feature.ts';
import { sel } from '../../x/selectors.ts';

/**
 * X injects modules into timelines as a heading cell followed by non-post cells (Who to follow,
 * Topics…). On a post's page, a heading after the replies starts "Discover more", where
 * everything below is recommendations.
 */
function classify(cell: HTMLElement, onStatus: boolean) {
  const previous = cell.previousElementSibling as HTMLElement | null;
  const inherited = previous?.dataset.elevenSuggestion;
  const hasPost = cell.querySelector(sel.tweet) !== null;
  const isHeading = !hasPost && cell.querySelector('h2') !== null;

  let kind: string | undefined;
  if (onStatus && (inherited === 'discover' || isHeading)) kind = 'discover';
  else if (isHeading || (inherited === 'module' && !hasPost)) kind = 'module';

  if (kind) cell.dataset.elevenSuggestion = kind;
  else delete cell.dataset.elevenSuggestion;
  return kind;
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
    let onStatus = false;
    ctx.onRoute((route) => {
      onStatus = route.name === 'status';
    });
    ctx.watch(sel.cell, (cell) => {
      // A cell can arrive before or after its neighbors, so settle the ones after it too.
      let next: HTMLElement | null = cell;
      while (next) {
        const before = next.dataset.elevenSuggestion;
        const after = classify(next, onStatus);
        if (next !== cell && before === after) break;
        next = next.nextElementSibling as HTMLElement | null;
      }
    });
  },
});
