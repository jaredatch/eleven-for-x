import { describe, expect, it } from 'vitest';
import { arrange, identify, orderOf, type RowFacts, validMenus } from '../src/core/menus.ts';

const icon = (d: string): RowFacts => ({ paths: [d] });
const MUTE = 'M16 22h-2.35l-.275-.219-3.842-3.073';

// A post's ⋯ menu on its own page, as X listed it on 2026-11-18.
const post: RowFacts[] = [
  icon('M10 4c-1.105 0-2 .9-2 2s.895 2 2 2 2-.9 2-2'),
  { testid: 'subscribe', paths: ['M12 4c-1.1 0-2 .9-2 2'] },
  { href: '/i/lists/add_member', paths: ['M5.5 4c-.28 0-.5.22'] },
  { paths: [MUTE, 'M16 6.586l4.293-4.293'] },
  { paths: [MUTE, 'M16 6.586l4.293-4.293'] },
  { testid: 'block', paths: ['M12 3.75c-4.55 0-8.25'] },
  { testid: 'tweetEngagements', href: '/a/status/1/quotes', paths: ['M8.75 21V3h2v18'] },
  icon('M0 0 a row X added later'),
  { testid: 'report', paths: ['M3 2h18.61l-3.5 7'] },
  { href: '/a/status/1/hidden', paths: ['M19 14h2v3h-2v-3z'] },
];

describe('identify', () => {
  it('tells rows apart by test id, link, and icon, and the two mute rows by position', () => {
    expect(identify('post', post)).toEqual([
      'follow',
      'subscribe',
      'lists',
      'mute',
      'muteConversation',
      'block',
      'activity',
      undefined,
      'report',
      'hiddenReplies',
    ]);
  });

  it('reads a lone mute row on the reader’s own post as the conversation’s', () => {
    const own = [icon('M16 6V4.5C16 3.12 14.88 2 13.5 2'), { paths: [MUTE] }];
    expect(identify('post', own)).toEqual(['delete', 'muteConversation']);
    const theirs = [{ paths: [MUTE] }, { testid: 'block', paths: [] }];
    expect(identify('post', theirs)).toEqual(['mute', 'block']);
  });

  it('knows the row Eleven adds to the post ⋯ menu', () => {
    const withRules = [...post, { paths: ['M9.5 4'], eleven: 'rules' }];
    expect(identify('post', withRules).at(-1)).toBe('personRules');
  });

  it('knows the rows Eleven adds to the Share menu', () => {
    const share = [
      icon('M12 4c-4.418 0-8 3.582-8 8 0 1.268'),
      { paths: ['x'], eleven: 'copy' },
      { paths: ['x'], eleven: 'save' },
      { paths: ['x'], eleven: 'copy-replies' },
      { paths: ['x'], eleven: 'save-replies' },
    ];
    expect(identify('share', share)).toEqual([
      'chat',
      'markdownCopy',
      'markdownSave',
      'markdownCopyReplies',
      'markdownSaveReplies',
    ]);
  });
});

describe('arrange', () => {
  const ids = identify('post', post);

  it('moves nothing without an order, and hides what is hidden', () => {
    expect(arrange('post', ids, { hidden: ['lists', 'pin'] })).toEqual({
      order: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9],
      hidden: [2],
    });
    expect(arrange('post', ids, undefined).hidden).toEqual([]);
  });

  it('puts known rows in the reader’s order and leaves an unknown row in its place', () => {
    const { order } = arrange('post', ids, { order: ['mute', 'report'] });
    // Mute and Report first; the rest as X has them; the unknown row still eighth.
    expect(order.map((i) => ids[i])).toEqual([
      'mute',
      'report',
      'follow',
      'subscribe',
      'lists',
      'muteConversation',
      'block',
      undefined,
      'activity',
      'hiddenReplies',
    ]);
  });

  it('hides and reorders the Rules for @handle row in the post ⋯ menu', () => {
    const withRules = identify('post', [...post, { paths: ['M9.5 4'], eleven: 'rules' }]);
    const arranged = arrange('post', withRules, {
      order: ['personRules', 'mute'],
      hidden: ['personRules'],
    });
    expect(arranged.order.map((i) => withRules[i]).slice(0, 3)).toEqual([
      'personRules',
      'mute',
      'follow',
    ]);
    expect(arranged.hidden).toEqual([10]);
  });

  it('hides and reorders the Markdown with-replies rows in the Share menu', () => {
    const shareIds = identify('share', [
      icon('M12 4c-4.418 0-8 3.582-8 8'),
      icon('M18.36 5.64c-1.95-1.96'),
      { paths: ['x'], eleven: 'copy' },
      { paths: ['x'], eleven: 'save' },
      { paths: ['x'], eleven: 'copy-replies' },
      { paths: ['x'], eleven: 'save-replies' },
    ]);
    const arranged = arrange('share', shareIds, {
      order: ['markdownCopyReplies', 'copyLink'],
      hidden: ['markdownSaveReplies'],
    });
    expect(arranged.order.map((i) => shareIds[i])).toEqual([
      'markdownCopyReplies',
      'copyLink',
      'chat',
      'markdownCopy',
      'markdownSave',
      'markdownSaveReplies',
    ]);
    expect(arranged.hidden).toEqual([5]);
  });
});

describe('stored menus', () => {
  it('lists rows the reader never placed after the ones they did', () => {
    expect(orderOf('share', { order: ['markdownCopy', 'nope'] })).toEqual([
      'markdownCopy',
      'chat',
      'copyLink',
      'bookmarkFolder',
      'markdownSave',
      'markdownCopyReplies',
      'markdownSaveReplies',
    ]);
  });

  it('keeps only known rows and menus, and drops a menu left as X has it', () => {
    expect(
      validMenus({
        post: { hidden: ['lists', 'lists', 'personRules', 'nope', 7], order: 'x' },
        share: { hidden: ['markdownSaveReplies'], order: ['markdownCopyReplies', 'copyLink'] },
        other: { hidden: ['chat'] },
      }),
    ).toEqual({
      post: { hidden: ['lists', 'personRules'] },
      share: { hidden: ['markdownSaveReplies'], order: ['markdownCopyReplies', 'copyLink'] },
    });
    expect(validMenus({ share: { hidden: [] } })).toEqual({});
    expect(validMenus(null)).toEqual({});
  });
});
