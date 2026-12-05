import { describe, expect, it } from 'vitest';
import { withRepostRule } from '../src/core/people.ts';

describe('withRepostRule', () => {
  const rule = withRepostRule({}, '42', 'someone', 'hide');

  it('keeps one rule per account, under its id', () => {
    expect(rule).toEqual({ '42': { handle: 'someone', reposts: 'hide' } });
    // The handle changed since; the rule is still theirs.
    expect(withRepostRule(rule, '42', 'renamed', 'show')).toEqual({
      '42': { handle: 'renamed', reposts: 'show' },
    });
  });

  it('forgets the account when its rule is cleared', () => {
    expect(withRepostRule(rule, '42', 'someone', undefined)).toEqual({});
    expect(withRepostRule(rule, '7', 'other', undefined)).toEqual(rule);
  });
});
