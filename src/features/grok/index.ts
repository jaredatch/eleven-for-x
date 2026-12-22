import { defineFeature } from '../../core/feature.ts';

export default defineFeature({
  id: 'grok',
  name: 'Grok',
  description: 'Hide Grok everywhere, or only where it gets in your way.',
  default: 'options',
  newClient: ['nav', 'posts', 'cards'],
  keywords: ['ai', 'xai', 'imagine', 'explain', 'profile summary', 'hover card'],
  options: {
    nav: { type: 'toggle', default: true, label: 'Menu item and floating button' },
    posts: { type: 'toggle', default: true, label: 'Buttons and suggestions on posts' },
    cards: { type: 'toggle', default: true, label: 'Profile Summary on profiles and cards' },
    compose: { type: 'toggle', default: true, label: 'Image generation in the composer' },
    search: { type: 'toggle', default: true, label: 'Summaries at the top of search' },
  },
});
