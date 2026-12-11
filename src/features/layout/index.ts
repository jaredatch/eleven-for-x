import { defineFeature } from '../../core/feature.ts';
import { sel } from '../../x/selectors.ts';

export default defineFeature({
  id: 'layout',
  name: 'Layout',
  description: 'A wider middle column, and a narrower sidebar or none at all.',
  default: 'options',
  keywords: [
    'width',
    'wide',
    'sidebar',
    'focus',
    'column',
    'narrow',
    'condensed',
    'compact',
    'footer',
    'terms',
    'privacy',
  ],
  options: {
    width: {
      type: 'range',
      default: 600,
      min: 600,
      max: 1000,
      step: 20,
      unit: 'px',
      label: 'Content width',
      description:
        'The middle column: timeline, posts, replies, profiles. It grows as far as the window allows.',
      neutral: 600,
    },
    media: {
      type: 'choice',
      default: 'normal',
      label: 'Photos and videos',
      description: 'Keep media at its usual size, or stretch it to the content width.',
      choices: [
        { value: 'normal', label: 'Normal size' },
        { value: 'fill', label: 'Fill width' },
      ],
      neutral: 'normal',
    },
    sidebar: {
      type: 'choice',
      default: 'show',
      label: 'The whole sidebar',
      choices: [
        { value: 'show', label: 'Show' },
        { value: 'hide', label: 'Hide' },
      ],
      neutral: 'show',
    },
    footer: {
      type: 'toggle',
      default: false,
      label: 'Footer links',
      description: 'Terms, Privacy, Cookies and the rest, under the sidebar.',
    },
    sidebarWidth: {
      type: 'choice',
      default: 'default',
      label: 'Sidebar width',
      description: 'Condensed narrows the column and tightens its cards.',
      neutral: 'default',
      choices: [
        { value: 'default', label: 'Default' },
        { value: 'condensed', label: 'Condensed' },
      ],
    },
  },
  run(ctx) {
    // main fits its columns (style.css), so while X shows a spinner in their place it has
    // nothing to fit. Remember the width it had with the columns in, for CSS to hold meanwhile.
    const root = document.documentElement;
    const observer = new ResizeObserver(([entry]) => {
      const width = entry?.borderBoxSize[0]?.inlineSize;
      if (width && entry.target.querySelector(sel.primaryColumn))
        root.style.setProperty('--eleven-layout-main', `${width}px`);
    });
    ctx.watch(sel.mainInner, (el) => observer.observe(el));
    return () => {
      observer.disconnect();
      root.style.removeProperty('--eleven-layout-main');
    };
  },
});
