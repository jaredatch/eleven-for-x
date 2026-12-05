import { defineFeature } from '../../core/feature.ts';

/**
 * A link to a post without its query string, when it has one: on a post's link the query is only
 * tracking (`?s=20`, `?a=…&s=20`). Anything that isn't exactly one such link is left alone.
 */
export function cleanLink(text: string): string | undefined {
  return text
    .trim()
    .match(/^(https:\/\/(?:x|twitter)\.com\/\w+\/status\/\d+(?:\/\w+)*)\?\S*$/)?.[1];
}

export default defineFeature({
  id: 'clean-links',
  name: 'Clean copy link',
  description: 'Copy link gives the plain link to a post, without X’s tracking codes.',
  default: true,
  keywords: ['share', 'url', 'tracking', 'clipboard'],
  run(ctx) {
    // X's "Copy link" selects the link in an off-screen element and copies that selection, so
    // the copy event is where the text can be swapped. X's menu is never touched.
    document.addEventListener(
      'copy',
      (event) => {
        const clean = cleanLink(String(getSelection()));
        if (!clean || !event.clipboardData) return;
        event.clipboardData.setData('text/plain', clean);
        event.preventDefault();
      },
      { capture: true, signal: ctx.signal },
    );
  },
});
