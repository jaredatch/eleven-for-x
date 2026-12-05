import { defineFeature } from '../../core/feature.ts';

export default defineFeature({
  id: 'composer',
  name: 'Post box above the Home timeline',
  description: 'The Post button in the menu still opens it.',
  default: false,
  keywords: ['compose', 'composer', "what's happening", 'write', 'tweet box', 'new post', 'home'],
});
