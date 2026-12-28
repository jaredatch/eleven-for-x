import { describe, expect, it } from 'vitest';
import { isPostPage, parseRoute } from '../src/core/route.ts';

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
