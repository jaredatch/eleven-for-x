import { defineFeature } from '../../core/feature.ts';

export default defineFeature({
  id: 'expand',
  name: 'Fewer “Show more” links',
  description:
    'On Home and on a post’s page, shows a post in full when it is at most this many times the length X shows.',
  default: false,
  keywords: ['show more', 'long posts', 'truncated', 'expand', 'read more', 'full text'],
  options: {
    limit: {
      type: 'choice',
      default: '200',
      label: 'Show in full up to',
      description:
        'How long the whole post may be, compared with the part X shows. At 2× the hidden part is no longer than what you already see.',
      choices: [
        { value: '150', label: 'Up to 1.5×' },
        { value: '200', label: 'Up to 2×' },
        { value: '300', label: 'Up to 3×' },
        { value: '400', label: 'Up to 4×' },
      ],
    },
  },
  page: (options) => ({ expandPosts: Number(options.limit) / 100 }),
});
