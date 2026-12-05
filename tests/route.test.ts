import { describe, expect, it } from 'vitest';
import { parseRoute } from '../src/core/route.ts';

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
