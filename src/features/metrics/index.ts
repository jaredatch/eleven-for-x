import { defineFeature } from '../../core/feature.ts';

/** Our own line icons (not X's artwork), 24×24, drawn in currentColor. */
const icon = (paths: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round">${paths}</svg>`;

const icons = {
  replies: icon('<path d="M4 5.5h16v11H10l-5 4v-4H4z"/>'),
  reposts: icon(
    '<path d="M5 11V8a2 2 0 0 1 2-2h11m0 0-3-3m3 3-3 3"/><path d="M19 13v3a2 2 0 0 1-2 2H6m0 0 3 3m-3-3 3-3"/>',
  ),
  likes: icon(
    '<path d="M12 20s-7.5-4.6-7.5-10.2A4.3 4.3 0 0 1 12 7.2a4.3 4.3 0 0 1 7.5 2.6C19.5 15.4 12 20 12 20z"/>',
  ),
  bookmarks: icon('<path d="M6.5 3.5h11v17l-5.5-4-5.5 4z"/>'),
  views: icon('<path d="M5 20v-7M10 20V5M15 20v-9M20 20v-5"/>'),
  followers: icon(
    '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0"/><path d="M15.5 4.6a3.5 3.5 0 0 1 0 6.8M18 14.2a6.5 6.5 0 0 1 3.5 5.8"/>',
  ),
};

const visibility = [
  { value: 'show', label: 'Show' },
  { value: 'hover', label: 'On hover' },
  { value: 'hide', label: 'Hide' },
] as const;

export default defineFeature({
  id: 'metrics',
  name: 'Counts',
  description: 'Buttons keep working; only the numbers go.',
  default: 'options',
  keywords: ['demetricator', 'counts', 'numbers', 'views', 'likes', 'followers', 'vanity'],
  options: {
    replies: {
      type: 'choice',
      default: 'show',
      neutral: 'show',
      label: 'Replies',
      choices: visibility,
      icon: icons.replies,
    },
    reposts: {
      type: 'choice',
      default: 'show',
      neutral: 'show',
      label: 'Reposts',
      choices: visibility,
      icon: icons.reposts,
    },
    likes: {
      type: 'choice',
      default: 'show',
      neutral: 'show',
      label: 'Likes',
      choices: visibility,
      icon: icons.likes,
    },
    bookmarks: {
      type: 'choice',
      default: 'show',
      neutral: 'show',
      label: 'Bookmarks',
      choices: visibility,
      icon: icons.bookmarks,
    },
    views: {
      type: 'choice',
      default: 'show',
      neutral: 'show',
      label: 'Views',
      choices: visibility,
      icon: icons.views,
    },
    followers: {
      type: 'choice',
      default: 'show',
      neutral: 'show',
      label: 'Followers',
      description: 'On profiles and hover cards.',
      choices: visibility,
      icon: icons.followers,
    },
  },
});
