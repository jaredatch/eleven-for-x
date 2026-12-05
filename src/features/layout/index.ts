import { defineFeature } from '../../core/feature.ts';

export default defineFeature({
  id: 'layout',
  name: 'Layout',
  description: 'A wider middle column, or no sidebar at all.',
  default: 'options',
  keywords: ['width', 'wide', 'sidebar', 'focus', 'column'],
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
  },
});
