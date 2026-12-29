export type RouteName =
  | 'home'
  | 'status'
  | 'profile'
  | 'search'
  | 'explore'
  | 'notifications'
  | 'list'
  | 'bookmarks'
  | 'messages'
  | 'settings'
  | 'compose'
  | 'other';

export interface Route {
  name: RouteName;
  path: string;
  /** Screen name for profile and status routes. */
  user?: string;
  /** Tweet id for status routes, list id for list routes. */
  id?: string;
}

// Top-level paths that look like /:user but aren't profiles.
const reserved = new Set([
  'home',
  'explore',
  'search',
  'notifications',
  'messages',
  'settings',
  'compose',
  'i',
  'login',
  'logout',
  'signup',
  'tos',
  'privacy',
  'account',
  'jobs',
]);

/**
 * A post's own page, with or without one of its photos or videos open over it. The lists of its
 * quotes and reposts have an address under it too, and are not the post itself.
 */
const postPage = /^\/\w+\/status\/\d+\/?(?:(?:photo|video)\/\d+\/?)?$/;

export function isPostPage(target: Route | string): boolean {
  const route = typeof target === 'string' ? parseRoute(target) : target;
  return route.name === 'status' && postPage.test(route.path);
}

/**
 * A list's own timeline, not /i/lists/suggested or a list's members, followers and other
 * sub-pages.
 */
const listPage = /^\/i\/lists\/\d+\/?$/;

/**
 * A profile's post timelines, not its lists, followers, following, media grid or other sub-pages.
 */
const profileTimeline = /^\/\w+(?:\/(?:with_replies|highlights|likes|reposts))?\/?$/;

/**
 * A timeline of posts where X may mix in "Who to follow" and similar modules: Home, a profile's
 * post tabs, or a list's own timeline.
 */
export function isPostTimeline(target: Route | string): boolean {
  const route = typeof target === 'string' ? parseRoute(target) : target;
  if (route.name === 'home') return true;
  if (route.name === 'list') return listPage.test(route.path);
  if (route.name === 'profile') return profileTimeline.test(route.path);
  return false;
}

export function parseRoute(path: string): Route {
  const parts = path.split('/').filter(Boolean);
  const [first = '', second, third] = parts;

  if (first === 'home') return { name: 'home', path };
  if (first === 'explore') return { name: 'explore', path };
  if (first === 'search') return { name: 'search', path };
  if (first === 'notifications') return { name: 'notifications', path };
  if (first === 'messages') return { name: 'messages', path };
  if (first === 'settings') return { name: 'settings', path };
  if (first === 'compose') return { name: 'compose', path };
  if (first === 'i') {
    if (second === 'lists' && third) return { name: 'list', path, id: third };
    if (second === 'bookmarks') return { name: 'bookmarks', path };
    if (second === 'chat') return { name: 'messages', path };
    return { name: 'other', path };
  }
  if (first && !reserved.has(first)) {
    if (second === 'status' && third && /^\d+$/.test(third)) {
      return { name: 'status', path, user: first, id: third };
    }
    return { name: 'profile', path, user: first };
  }
  return { name: 'other', path };
}
