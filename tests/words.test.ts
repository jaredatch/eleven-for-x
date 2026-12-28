import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  cleanPostText,
  compileWord,
  compileWords,
  formatWordEntry,
  getCompiledWords,
  getWords,
  hasActiveWords,
  loadWords,
  MAX_WORD_LENGTH,
  MAX_WORDS,
  matchWords,
  onWordsChanged,
  stripHandles,
  updateWords,
  validWord,
  validWords,
} from '../src/core/words.ts';

const match = (entry: string, text: string) => matchWords(compileWords([entry]), text);

describe('plain word matching', () => {
  it('is case-insensitive for ASCII and Unicode letters', () => {
    expect(match('MRR', 'hitting $10k mrr today')).toBe('MRR');
    expect(match('mrr', 'OUR MRR DOUBLED')).toBe('mrr');
    expect(match('café', 'Best CAFÉ in town')).toBe('café');
    expect(match('москва', 'Новости из МОСКВА сегодня')).toBe('москва');
    expect(match('ελλάδα', 'Η ΕΛΛΆΔΑ είναι όμορφη')).toBe('ελλάδα');
  });

  it('requires boundaries beside letters and digits on letter/digit sides', () => {
    expect(match('MRR', 'growing MRR fast')).toBe('MRR');
    expect(match('MRR', 'MRR.')).toBe('MRR');
    expect(match('MRR', '(MRR)!')).toBe('MRR');
    expect(match('MRR', '#MRR')).toBe('MRR');
    expect(match('MRR', 'MRR-focused')).toBe('MRR');
    expect(match('MRR', '10kMRR')).toBeUndefined();
    expect(match('MRR', '100MRR')).toBeUndefined();
    expect(match('MRR', 'MRRs')).toBeUndefined();
    expect(match('MRR', 'MRR2026')).toBeUndefined();

    expect(match('ai', 'train daily said openai airdrop')).toBeUndefined();
    expect(match('ai', 'new AI model')).toBe('ai');
    expect(match('ai', 'AI’s impact')).toBe('ai');

    expect(match('web3', 'building web3 apps')).toBe('web3');
    expect(match('web3', 'web3.0 launch')).toBe('web3');
    expect(match('web3', 'web30')).toBeUndefined();
    expect(match('web3', 'myweb3')).toBeUndefined();
    expect(match('web3', '2web3')).toBeUndefined();
    expect(match('2026', 'goals for 2026!')).toBe('2026');
    expect(match('2026', '20260')).toBeUndefined();
    expect(match('2026', 'v2026')).toBeUndefined();
  });

  it('respects Unicode letter and combining mark boundaries', () => {
    expect(match('a', 'aé')).toBeUndefined();
    expect(match('a', 'éa')).toBeUndefined();
    expect(match('a', 'aБ')).toBeUndefined();
    expect(match('café', 'cafés')).toBeUndefined();
    expect(match('café', 'decafé')).toBeUndefined();
    expect(match('café', 'café2')).toBeUndefined();
    expect(match('café', 'a café, please')).toBe('café');

    expect(match('cafe', 'cafe\u0301')).toBeUndefined();
    expect(match('café', 'cafe\u0301')).toBe('café');
  });

  it('never matches inside an @handle token unless the entry itself starts with @', () => {
    // Plain word without @ must not match at the start or inside an @handle.
    expect(match('grok', 'hi @grok')).toBeUndefined();
    expect(match('grok', 'hi @grok_bot')).toBeUndefined();
    expect(match('grok', 'hi @my_grok')).toBeUndefined();
    expect(match('grok', 'hi @my_grok_bot')).toBeUndefined();
    expect(match('bot', 'hi @grok_bot')).toBeUndefined();
    expect(match('grok_bot', 'hi @grok_bot')).toBeUndefined();
    expect(match('grok', '@grok hello')).toBeUndefined();
    // Same word outside an @handle still matches (including hashtags/cashtags).
    expect(match('grok', 'hi grok')).toBe('grok');
    expect(match('grok', 'hi #grok')).toBe('grok');
    expect(match('grok', 'hi $grok')).toBe('grok');
    expect(match('grok', '@alice grok is wild')).toBe('grok');
    // Spaceless script text immediately after a handle is not part of the ASCII handle.
    expect(match('仮想通貨', '@alice仮想通貨')).toBe('仮想通貨');

    // An entry starting with @ matches that exact handle and nothing longer.
    expect(match('@grok', 'hi @grok')).toBe('@grok');
    expect(match('@grok', 'hi @GROK!')).toBe('@grok');
    expect(match('@grok', '@grok, explain')).toBe('@grok');
    expect(match('@grok', '@grok教えて')).toBe('@grok');
    expect(match('@grok', 'hi @grok_bot')).toBeUndefined();
    expect(match('@grok', 'hi @groks')).toBeUndefined();
    expect(match('@grok', 'hi @grok2')).toBeUndefined();
    expect(match('@grok', 'foo@grok.com')).toBeUndefined();

    // Replacing a handle cannot let a phrase match across it, and a lone @ stays a symbol entry.
    expect(match('hi there', 'hi @grok there')).toBeUndefined();
    expect(match('@', 'meet @ 5pm')).toBe('@');
    expect(match('@', 'hi @grok')).toBeUndefined();
    // Full-width ＠ is not a handle sign.
    expect(match('grok', 'hi ＠grok')).toBe('grok');
  });

  it('strips handles in one linear pass without variable-length lookbehind', () => {
    const compiled = compileWords(['a']);
    const regex = compiled.entries[0]?.regex as RegExp;
    // Plain regexes never use quantifiers inside lookbehinds (which can go quadratic).
    expect(regex.source).not.toMatch(/\(\?<[=!][^)]*(?:[*+]|(?<!\()\?|\{\d+,)/);

    const huge = `@${'a'.repeat(25_000)}`;
    expect(stripHandles(huge)).toBe('\0');

    const seen: string[] = [];
    const spy = vi.spyOn(regex, 'test').mockImplementation((input) => {
      seen.push(input);
      return RegExp.prototype.test.call(regex, input);
    });
    expect(matchWords(compiled, huge)).toBeUndefined();
    // The entry regex only inspects the single-char placeholder, never the 25,000-char handle.
    expect(seen).toEqual(['\0']);
    spy.mockRestore();
  });

  it('treats straight and curly apostrophes as equivalent in plain entries', () => {
    expect(match("don't", 'I don’t think so')).toBe("don't");
    expect(match('don’t', "I don't think so")).toBe('don’t');
    expect(match('don’t', 'I DON’T think so')).toBe('don’t');
    // Custom regexes see exact characters without rewriting apostrophes.
    expect(match("/don't/", 'I don’t think so')).toBeUndefined();
  });

  it('needs no boundary on a side that is a symbol', () => {
    expect(match('$BTC', 'buy $BTC now')).toBe('$BTC');
    expect(match('$BTC', 'buy$BTC now')).toBe('$BTC');
    expect(match('$BTC', '($BTC)!')).toBe('$BTC');
    expect(match('$BTC', '$BTCE')).toBeUndefined();
    expect(match('$BTC', '$BTC2')).toBeUndefined();

    expect(match('#ad', 'great product #ad')).toBe('#ad');
    expect(match('#ad', 'product#ad')).toBe('#ad');
    expect(match('#ad', '#ads')).toBeUndefined();
    expect(match('#ad', '#advertising')).toBeUndefined();

    expect(match('C++', 'learning C++ today')).toBe('C++');
    expect(match('C++', 'C++20 features')).toBe('C++');
    expect(match('C++', 'ABC++')).toBeUndefined();
    expect(match('C++', '2C++')).toBeUndefined();

    expect(match('100%', '100% legit')).toBe('100%');
    expect(match('100%', '100%real')).toBe('100%');
    expect(match('100%', '2100%')).toBeUndefined();

    expect(match('🚀', 'to the moon🚀soon')).toBe('🚀');
    expect(match('!!!', 'wow!!!really')).toBe('!!!');
  });

  it('escapes regex metacharacters in plain entries', () => {
    expect(match('a.b', 'a.b')).toBe('a.b');
    expect(match('a.b', 'axb')).toBeUndefined();
    expect(match('[promo]', 'see [promo] inside')).toBe('[promo]');
    expect(match('(free)', 'get it (free) now')).toBe('(free)');
    expect(match('foo|bar', 'foo')).toBeUndefined();
    expect(match('foo|bar', 'foo|bar')).toBe('foo|bar');
    expect(match('/s', 'great idea /s')).toBe('/s');
    expect(match('/s', 'great idea /s!')).toBe('/s');
    expect(match('/s', '/something')).toBeUndefined();
  });

  it('matches phrases across spaces and line breaks with whole-word edges', () => {
    expect(match('cold outreach', 'tried cold outreach yesterday')).toBe('cold outreach');
    expect(match('cold outreach', 'tried Cold\n  Outreach yesterday')).toBe('cold outreach');
    expect(match('cold outreach', 'scold outreach')).toBeUndefined();
    expect(match('cold outreach', 'cold outreaches')).toBeUndefined();
  });

  it('matches anywhere in scripts without spaces between words', () => {
    expect(match('加密货币', '这是一个加密货币广告')).toBe('加密货币');
    expect(match('加密货币', 'abc加密货币xyz')).toBe('加密货币');

    expect(match('仮想通貨', '今日は仮想通貨が話題')).toBe('仮想通貨');
    expect(match('すごい', 'これはすごいですね')).toBe('すごい');
    expect(match('ビットコイン', '最新のビットコイン価格')).toBe('ビットコイン');
    expect(match('ユーザー', '新規ユーザー登録')).toBe('ユーザー');

    expect(match('คริปโต', 'ข่าวคริปโตวันนี้')).toBe('คริปโต');
    expect(match('ข่าว', 'อ่านข่าววันนี้')).toBe('ข่าว');

    expect(match('AI', '最新のAIニュース')).toBe('AI');
    expect(match('BTC', '今天BTC涨了')).toBe('BTC');
    expect(match('AI', 'ข่าวAIวันนี้')).toBe('AI');
    expect(match('AI', '最新AInews')).toBeUndefined();
    expect(match('AI', '最新xAIニュース')).toBeUndefined();
  });
});

describe('pattern matching (/pattern/flags)', () => {
  it('runs valid patterns with flags from i, m, s, u', () => {
    expect(match('/airdrop|giveaway/i', 'Huge GIVEAWAY today')).toBe('/airdrop|giveaway/i');
    expect(match('/MRR/', 'our mrr grew')).toBeUndefined();
    expect(match('/MRR/', 'our MRR grew')).toBe('/MRR/');
    expect(match('/^breaking:/im', 'line 1\nBreaking: news')).toBe('/^breaking:/im');
    expect(match('/foo.bar/s', 'foo\nbar')).toBe('/foo.bar/s');
    expect(match('/foo.bar/', 'foo\nbar')).toBeUndefined();
    expect(match('/\\p{Emoji_Presentation}/u', 'hello 🎉')).toBe('/\\p{Emoji_Presentation}/u');
    expect(match('/a\\/b/iu', 'see A/B test')).toBe('/a\\/b/iu');
  });

  it('keeps invalid patterns harmless: marked invalid, never matches, never throws', () => {
    const bad = [
      '/[unclosed/i',
      '/(abc/',
      '/*star/',
      '//',
      '//i',
      '/foo/g',
      '/foo/y',
      '/foo/d',
      '/foo/v',
      '/foo/x',
      '/foo/I',
      '/foo/ii',
      '/\\p{NotAProperty}/u',
    ];
    for (const raw of bad) {
      const entry = compileWord(raw);
      expect(entry.pattern, raw).toBe(true);
      expect(entry.regex, raw).toBeUndefined();
      expect(entry.error, raw).toBe('Invalid pattern');
      expect(() => match(raw, 'foo bar everything')).not.toThrow();
      expect(match(raw, 'foo bar everything'), raw).toBeUndefined();
    }
    expect(compileWords(bad).active).toBe(false);
  });

  it('rejects patterns that match the empty string with a clear reason', () => {
    for (const raw of ['/x*/', '/a?/', '/foo|/', '/(?:)/', '/^/', '/$/', '/a{0,3}/i']) {
      const entry = compileWord(raw);
      expect(entry.pattern, raw).toBe(true);
      expect(entry.regex, raw).toBeUndefined();
      expect(entry.error, raw).toBe('Matches everything');
      expect(match(raw, 'any post at all'), raw).toBeUndefined();
    }
    expect(compileWords(['/x*/']).active).toBe(false);
  });

  it('returns the first matching entry in list order, skipping invalid patterns', () => {
    const compiled = compileWords(['/[broken/i', '/x*/', 'first', 'second']);
    expect(compiled.active).toBe(true);
    expect(matchWords(compiled, 'second and first')).toBe('first');
    expect(matchWords(compiled, 'only second')).toBe('second');
  });
});

describe('cleanPostText', () => {
  it('removes only t.co links (including back-to-back), keeps adjacent text separated by punctuation, and trims', () => {
    expect(cleanPostText('check https://t.co/mrr123 out')).toBe('check out');
    expect(cleanPostText('https://t.co/abchttps://t.co/grok')).toBe('');
    expect(cleanPostText('https://t.co/abchttp://t.co/grok')).toBe('');
    expect(cleanPostText('https://t.co/abcdef1234—MRR')).toBe('—MRR');
    expect(cleanPostText('https://t.co/abcdef1234-MRR')).toBe('-MRR');
    expect(cleanPostText('[https://t.co/abcdef1234]MRR')).toBe('[ ]MRR');
    expect(cleanPostText('(https://t.co/abcdef1234)MRR')).toBe('( )MRR');
    expect(cleanPostText('https://t.co/abc hello')).toBe('hello');
    expect(cleanPostText('hello https://t.co/abc')).toBe('hello');
    expect(cleanPostText('https://t.co/abc   hello   world  ')).toBe('hello world');
    expect(cleanPostText('line 1 https://t.co/abc\nBreaking: news')).toBe('line 1\nBreaking: news');
    expect(cleanPostText('AT&amp;T &lt;news&gt;')).toBe('AT&T <news>');
    // Non-t.co strings are left untouched (X rewrites real links to t.co in its API text).
    expect(cleanPostText('https://example.com?q=grok')).toBe('https://example.com?q=grok');
    expect(cleanPostText('https://example.com#grok')).toBe('https://example.com#grok');
    expect(cleanPostText('https://example.com/a_(grok)')).toBe('https://example.com/a_(grok)');
  });

  it('matches anchors and text stuck to t.co links by punctuation, while ignoring t.co slugs and entity names', () => {
    expect(match('MRR', cleanPostText('https://t.co/abcdef1234—MRR'))).toBe('MRR');
    expect(match('MRR', cleanPostText('https://t.co/abcdef1234-MRR'))).toBe('MRR');
    expect(match('MRR', cleanPostText('[https://t.co/abcdef1234]MRR'))).toBe('MRR');
    expect(match('grok', cleanPostText('https://t.co/abchttps://t.co/grok'))).toBeUndefined();
    expect(match('/^hello$/', cleanPostText('https://t.co/abc hello'))).toBe('/^hello$/');
    expect(match('/^hello$/', cleanPostText('hello https://t.co/abc'))).toBe('/^hello$/');
    expect(match('/^breaking:/im', cleanPostText('line 1\nBreaking: news'))).toBe('/^breaking:/im');
    expect(match('co', cleanPostText('cute cat https://t.co/abc123'))).toBeUndefined();
    expect(match('amp', cleanPostText('cats &amp; dogs'))).toBeUndefined();
    expect(match('AT&T', cleanPostText('AT&amp;T deal'))).toBe('AT&T');
    // Non-t.co URLs are not stripped, so plain words inside their query/fragment/parens match.
    expect(match('grok', cleanPostText('https://example.com?q=grok'))).toBe('grok');
    expect(match('grok', cleanPostText('https://example.com#grok'))).toBe('grok');
    expect(match('grok', cleanPostText('https://example.com/a_(grok)'))).toBe('grok');
  });
});

describe('formatWordEntry', () => {
  it('wraps entries in Unicode isolates, strips line/paragraph/control chars, and cuts cleanly', () => {
    expect(formatWordEntry('MRR')).toBe('\u2068MRR\u2069');
    expect(formatWordEntry('مرحبا')).toBe('\u2068مرحبا\u2069');
    expect(formatWordEntry('a'.repeat(30))).toBe(`\u2068${'a'.repeat(30)}\u2069`);
    expect(formatWordEntry('a'.repeat(31))).toBe(`\u2068${'a'.repeat(29)}…\u2069`);
    expect(formatWordEntry('🚀'.repeat(35))).toBe(`\u2068${'🚀'.repeat(29)}…\u2069`);
    // Line/paragraph breaks (LF, CR, FF, VT, NEL, FS..US, LS, PS) collapse to single spaces.
    expect(formatWordEntry('a\nb\fc\u0085d\u001Ce\u001Ff\vg')).toBe('\u2068a b c d e f g\u2069');
    // Bidi overrides/marks/isolates and remaining C0/C1 controls are stripped.
    expect(formatWordEntry('a\u2069\u202E\u200F\u061C\u0000\u0007\u009Fb')).toBe('\u2068ab\u2069');
  });
});

describe('validation and storage', () => {
  afterEach(async () => {
    await updateWords(() => []);
    (chrome.storage.local as unknown as { clear(): void }).clear();
  });

  it('uses UTF-16 length consistently with maxlength, avoids broken surrogates, and trims after cut', () => {
    expect(validWord('  MRR  ')).toBe('MRR');
    expect(validWord('   ')).toBeUndefined();
    expect(validWord(42)).toBeUndefined();
    expect(validWord('a\nb\fc\u0085d')).toBe('a b c d');
    expect(validWord('x'.repeat(150))?.length).toBe(MAX_WORD_LENGTH);
    // 50 emoji = 100 UTF-16 units; 60 emoji cuts cleanly to 50 emoji (100 UTF-16 units).
    const cutEmoji = validWord('🚀'.repeat(60)) ?? '';
    expect(cutEmoji.length).toBe(MAX_WORD_LENGTH);
    expect([...cutEmoji]).toHaveLength(50);
    // High surrogate at index 99 is not orphaned.
    const oddEmoji = validWord(`a${'🚀'.repeat(60)}`) ?? '';
    expect(oddEmoji.length).toBe(MAX_WORD_LENGTH - 1);
    expect(oddEmoji).toBe(`a${'🚀'.repeat(49)}`);
    // Trailing space created at the cut edge is trimmed so validation is idempotent.
    const spaced = validWord(`${'a'.repeat(99)}  extra`) ?? '';
    expect(spaced).toBe('a'.repeat(99));
    expect(validWord(spaced)).toBe(spaced);

    const many = Array.from({ length: 250 }, (_, i) => `word${i}`);
    expect(validWords(many)).toHaveLength(MAX_WORDS);
    expect(validWords(['MRR', ' MRR ', '', null, '/[bad/i'])).toEqual(['MRR', '/[bad/i']);
    expect(validWords('not an array')).toEqual([]);
  });

  it('compiles once per change, bumps version, and notifies listeners', async () => {
    const heard = vi.fn();
    const off = onWordsChanged(heard);
    const v0 = getCompiledWords().version;

    await updateWords(() => ['MRR']);
    expect(getWords()).toEqual(['MRR']);
    expect(hasActiveWords()).toBe(true);
    const compiled1 = getCompiledWords();
    expect(compiled1.version).toBe(v0 + 1);
    expect(getCompiledWords()).toBe(compiled1);
    expect(heard).toHaveBeenCalledTimes(1);

    // No-op update does not bump version or notify.
    await updateWords((list) => [...list]);
    expect(getCompiledWords()).toBe(compiled1);
    expect(heard).toHaveBeenCalledTimes(1);

    // Invalid-only list is not active.
    await updateWords(() => ['/[bad/i', '/x*/']);
    expect(hasActiveWords()).toBe(false);
    expect(getCompiledWords().version).toBe(v0 + 2);

    // Loads from storage.local.
    await chrome.storage.local.set({ words: ['alpha', '/beta/i'] });
    expect(await loadWords()).toEqual(['alpha', '/beta/i']);
    expect(getWords()).toEqual(['alpha', '/beta/i']);
    expect(hasActiveWords()).toBe(true);
    off();
  });

  it('replays updates against storage, reconciles outside changes mid-flight, and recovers from failed reads/writes', async () => {
    await loadWords();
    await updateWords(() => ['alpha']);
    // Another tab already wrote 'beta' before this tab heard onChanged.
    await chrome.storage.local.set({ words: ['alpha', 'beta'] });
    expect(getWords()).toEqual(['alpha']);

    await updateWords((list) => [...list, 'gamma']);
    expect(getWords()).toEqual(['alpha', 'beta', 'gamma']);
    expect((await chrome.storage.local.get('words')).words).toEqual(['alpha', 'beta', 'gamma']);

    // Outside storage change delivered while a local write is in flight is reconciled once at settle
    // (without replaying intermediate states to listeners).
    const onChanged = vi.mocked(chrome.storage.onChanged.addListener).mock.calls.at(-1)?.[0];
    const snapshots: (readonly string[])[] = [];
    const off = onWordsChanged(() => snapshots.push([...getWords()]));

    const realSet = chrome.storage.local.set;
    let releaseSet!: () => void;
    const setBlocked = new Promise<void>((resolve) => {
      releaseSet = resolve;
    });
    const setSpy = vi.spyOn(chrome.storage.local, 'set').mockImplementationOnce(async (items) => {
      await setBlocked;
      await realSet(items);
      const written = (items as { words: string[] }).words;
      // Simulate another tab writing 'outside' right after our set, delivering onChanged mid-flight.
      await realSet({ words: [...written, 'outside'] });
      onChanged?.({ words: { newValue: [...written, 'outside'] } }, 'local');
    });

    const p1 = updateWords((list) => [...list, 'delta']);
    const p2 = updateWords((list) => [...list, 'epsilon']);
    // Optimistic snapshots happened synchronously; neither set has finished yet.
    expect(snapshots).toEqual([
      ['alpha', 'beta', 'gamma', 'delta'],
      ['alpha', 'beta', 'gamma', 'delta', 'epsilon'],
    ]);
    snapshots.length = 0;
    releaseSet();
    await Promise.all([p1, p2]);
    setSpy.mockRestore();
    // Listeners heard the final reconciled list once, never an intermediate one.
    expect(getWords()).toEqual(['alpha', 'beta', 'gamma', 'delta', 'outside', 'epsilon']);
    expect(snapshots).toEqual([['alpha', 'beta', 'gamma', 'delta', 'outside', 'epsilon']]);

    // Single write where another tab overwrites storage and fires onChanged right before settle:
    // the final reconciliation read catches it even though onChanged was deferred mid-flight.
    snapshots.length = 0;
    const setSpy2 = vi.spyOn(chrome.storage.local, 'set').mockImplementationOnce(async (items) => {
      await realSet(items);
      const after = [...(items as { words: string[] }).words, 'late'];
      await realSet({ words: after });
      onChanged?.({ words: { newValue: after } }, 'local');
    });
    await updateWords((list) => [...list, 'zeta']);
    setSpy2.mockRestore();
    expect(getWords()).toEqual([
      'alpha',
      'beta',
      'gamma',
      'delta',
      'outside',
      'epsilon',
      'zeta',
      'late',
    ]);
    expect(snapshots).toEqual([
      ['alpha', 'beta', 'gamma', 'delta', 'outside', 'epsilon', 'zeta'],
      ['alpha', 'beta', 'gamma', 'delta', 'outside', 'epsilon', 'zeta', 'late'],
    ]);

    // Known limit without a background writer: two tabs that both read before either writes lose one.
    await updateWords(() => ['base']);
    const getSpy = vi.spyOn(chrome.storage.local, 'get');
    let releaseRead!: () => void;
    const readBlocked = new Promise<void>((resolve) => {
      releaseRead = resolve;
    });
    getSpy.mockImplementationOnce(async () => {
      const value = { words: ['base'] };
      await readBlocked;
      return value;
    });
    const overlapping = updateWords((list) => [...list, 'tabA']);
    // Meanwhile tab B also read ['base'] and wrote ['base', 'tabB'] before tab A wrote.
    await realSet({ words: ['base', 'tabB'] });
    releaseRead();
    await overlapping;
    getSpy.mockRestore();
    expect(getWords()).toEqual(['base', 'tabA']);

    // Failed write (e.g. failed Reset) reverts optimistic state to storage and keeps queue usable.
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const failSet = vi.spyOn(chrome.storage.local, 'set').mockRejectedValueOnce(new Error('quota'));
    await updateWords(() => []);
    failSet.mockRestore();
    expect(getWords()).toEqual(['base', 'tabA']);

    // Failed read also reverts optimistic state, even if the recovery read fails too.
    const failGet = vi
      .spyOn(chrome.storage.local, 'get')
      .mockRejectedValueOnce(new Error('read 1'))
      .mockRejectedValueOnce(new Error('read 2'));
    await updateWords(() => ['lost']);
    failGet.mockRestore();
    expect(getWords()).toEqual(['base', 'tabA']);

    // Next edit after failures succeeds cleanly.
    await updateWords((list) => [...list, 'recovered']);
    expect(getWords()).toEqual(['base', 'tabA', 'recovered']);
    expect((await chrome.storage.local.get('words')).words).toEqual(['base', 'tabA', 'recovered']);

    errSpy.mockRestore();
    off();
  });
});
