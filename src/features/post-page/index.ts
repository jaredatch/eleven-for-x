import { defineFeature } from '../../core/feature.ts';

export default defineFeature({
  id: 'post-page',
  name: 'Post pages',
  description: 'The order replies come in, and the controls under a post that you never use.',
  default: 'options',
  keywords: [
    'reply order',
    'sort',
    'relevant',
    'dropdown',
    'view quotes',
    'quotes',
    'reply box',
    'post your reply',
    'composer',
  ],
  options: {
    reply: {
      type: 'toggle',
      default: false,
      label: 'Reply box under the post',
      description: 'The reply button on the post still opens it.',
    },
    sort: {
      type: 'toggle',
      default: false,
      label: 'Reply order menu',
      description: 'The “Relevant” dropdown above the replies.',
    },
    quotes: { type: 'toggle', default: false, label: '“View quotes” link' },
    order: {
      type: 'choice',
      default: 'relevant',
      label: 'Reply order',
      description: 'For every post. Relevant is X’s ranking.',
      neutral: 'relevant',
      choices: [
        { value: 'relevant', label: 'Relevant' },
        { value: 'recent', label: 'Recent' },
        { value: 'likes', label: 'Likes' },
      ],
    },
  },
  // Relevant is X's default, so Eleven leaves the request alone: picking another order in X's own
  // reply sort menu still works for that post.
  page: ({ order }) => ({
    repliesRanking: order === 'recent' ? 'Recency' : order === 'likes' ? 'Likes' : '',
  }),
});
