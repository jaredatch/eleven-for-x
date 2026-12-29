import { describe, expect, it } from 'vitest';
import { isPostPage, isPostTimeline, parseRoute } from '../src/core/route.ts';

describe('parseRoute', () => {
  it.each([
    ['/home', { name: 'home' }],
    ['/jack/status/20', { name: 'status', user: 'jack', id: '20' }],
    ['/jack/status/20/photo/1', { name: 'status', user: 'jack', id: '20' }],
    ['/jack', { name: 'profile', user: 'jack' }],
    ['/jack/with_replies', { name: 'profile', user: 'jack' }],
    ['/i/lists/123', { name: 'list', id: '123' }],
    ['/i/bookmarks', { name: 'bookmarks' }],
    ['/search', { name: 'search' }],
    ['/i/grok', { name: 'other' }],
  ])('%s', (path, expected) => {
    expect(parseRoute(path)).toEqual({ path, ...expected });
  });
});

describe('isPostPage', () => {
  it.each([
    ['/jack/status/20', true],
    ['/jack/status/20/', true],
    ['/jack/status/20/photo/1', true],
    ['/jack/status/20/video/2/', true],
    ['/jack/status/20/quotes', false],
    ['/jack/status/20/retweets', false],
    ['/jack/status/20/analytics', false],
    ['/home/status/20', false],
    ['/home', false],
    ['/jack', false],
  ])('%s → %s', (path, expected) => {
    expect(isPostPage(path)).toBe(expected);
    expect(isPostPage(parseRoute(path))).toBe(expected);
  });
});

describe('isPostTimeline', () => {
  it.each([
    ['/home', true],
    ['/home/', true],
    ['/jack', true],
    ['/jack/', true],
    ['/jack/with_replies', true],
    ['/jack/highlights', true],
    ['/jack/likes', true],
    ['/jack/reposts', true],
    ['/i/lists/123', true],
    ['/i/lists/123/', true],
    ['/jack/lists', false],
    ['/jack/lists/memberships', false],
    ['/jack/followers', false],
    ['/jack/following', false],
    ['/jack/verified_followers', false],
    ['/jack/media', false],
    ['/jack/articles', false],
    ['/i/lists/suggested', false],
    ['/i/lists/123/members', false],
    ['/i/lists/123/followers', false],
    ['/i/connect_people', false],
    ['/i/bookmarks', false],
    ['/explore', false],
    ['/explore/tabs/for-you', false],
    ['/search', false],
    ['/notifications', false],
    ['/jack/status/20', false],
    ['/jack/status/20/retweets', false],
  ])('%s → %s', (path, expected) => {
    expect(isPostTimeline(path)).toBe(expected);
    expect(isPostTimeline(parseRoute(path))).toBe(expected);
  });
});
