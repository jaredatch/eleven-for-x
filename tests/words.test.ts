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
  validWordEntry,
  validWords,
  type WordEntry,
} from '../src/core/words.ts';

const match = (entry: WordEntry | string, text: string) => matchWords(compileWords([entry]), text);
const w = (text: string, opts?: Omit<WordEntry, 'text'>): WordEntry => ({ text, ...opts });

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

  it('supports case-sensitive matching (case: true) while keeping boundaries and handle rules', () => {
    expect(match(w('US', { case: true }), 'the US economy')).toBe('US');
    expect(match(w('US', { case: true }), 'US.')).toBe('US');
    expect(match(w('US', { case: true }), '#US')).toBe('US');
    expect(match(w('US', { case: true }), 'join us today')).toBeUndefined();
    expect(match(w('US', { case: true }), 'Us vs them')).toBeUndefined();
    expect(match(w('US', { case: true }), 'USA today')).toBeUndefined();
    expect(match(w('US', { case: true }), 'hi @US today')).toBeUndefined();
    expect(match(w('US', { case: true }), 'hi @US_news')).toBeUndefined();

    // Unicode letters, combining marks (NFC), and curly apostrophes.
    expect(match(w('café', { case: true }), 'a café, please')).toBe('café');
    expect(match(w('café', { case: true }), 'a cafe\u0301, please')).toBe('café');
    expect(match(w('café', { case: true }), 'a CAFÉ, please')).toBeUndefined();
    expect(match(w('Café', { case: true }), 'a café, please')).toBeUndefined();
    expect(match(w("Don't", { case: true }), 'Don’t stop')).toBe("Don't");
    expect(match(w("Don't", { case: true }), 'don’t stop')).toBeUndefined();

    // Handle entries respect case: true too.
    expect(match(w('@Grok', { case: true }), 'hi @Grok')).toBe('@Grok');
    expect(match(w('@Grok', { case: true }), 'hi @grok')).toBeUndefined();
    expect(match(w('@Grok', { case: true }), 'hi @GROK')).toBeUndefined();
    expect(match(w('@Grok', { case: true }), 'hi @Grok_bot')).toBeUndefined();
    expect(match(w('@Grok', { case: true }), 'foo@Grok.com')).toBeUndefined();

    // Spaceless scripts beside Latin words.
    expect(match(w('AI', { case: true }), '最新のAIニュース')).toBe('AI');
    expect(match(w('AI', { case: true }), '最新のaiニュース')).toBeUndefined();
    expect(match(w('AI', { case: true }), '最新AInews')).toBeUndefined();
  });

  it('supports matching inside longer words (inside: true) while keeping handle rules', () => {
    expect(match(w('coin', { inside: true }), 'coin')).toBe('coin');
    expect(match(w('coin', { inside: true }), 'bitcoin')).toBe('coin');
    expect(match(w('coin', { inside: true }), 'coins')).toBe('coin');
    expect(match(w('coin', { inside: true }), 'BITCOINS')).toBe('coin');
    expect(match(w('coin', { inside: true }), 'coining a term')).toBe('coin');
    expect(match(w('coin', { inside: true }), '#bitcoin')).toBe('coin');

    // Never inside an @handle unless the entry starts with @.
    expect(match(w('coin', { inside: true }), 'hi @coinbase')).toBeUndefined();
    expect(match(w('coin', { inside: true }), 'hi @bitcoin_bro')).toBeUndefined();
    expect(match(w('coin', { inside: true }), 'hi @mycoin')).toBeUndefined();
    expect(match(w('coin', { inside: true }), '@alice bitcoin')).toBe('coin');
    expect(match(w('hi there', { inside: true }), 'hi @grok there')).toBeUndefined();
    expect(match(w('@', { inside: true }), 'hi @grok')).toBeUndefined();

    // Phrases and regex metacharacters still escape and normalize whitespace.
    expect(match(w('cold outreach', { inside: true }), 'scold\noutreaches')).toBe('cold outreach');
    expect(match(w('a.b', { inside: true }), 'xa.by')).toBe('a.b');
    expect(match(w('a.b', { inside: true }), 'xaxby')).toBeUndefined();

    // Handle entries with inside: true match handles starting with that prefix, never emails.
    expect(match(w('@grok', { inside: true }), 'hi @grok')).toBe('@grok');
    expect(match(w('@grok', { inside: true }), 'hi @grok_bot')).toBe('@grok');
    expect(match(w('@grok', { inside: true }), 'hi @GROKS')).toBe('@grok');
    expect(match(w('@grok', { inside: true }), 'foo@grok.com')).toBeUndefined();
  });

  it('supports case: true and inside: true together while keeping handle rules', () => {
    expect(match(w('US', { case: true, inside: true }), 'USA')).toBe('US');
    expect(match(w('US', { case: true, inside: true }), 'USNews')).toBe('US');
    expect(match(w('US', { case: true, inside: true }), 'MUSE')).toBe('US');
    expect(match(w('US', { case: true, inside: true }), 'use')).toBeUndefined();
    expect(match(w('US', { case: true, inside: true }), 'bus')).toBeUndefined();
    expect(match(w('US', { case: true, inside: true }), 'hi @USA_news')).toBeUndefined();
    expect(match(w('AI', { case: true, inside: true }), '最新AInews')).toBe('AI');
    expect(match(w('AI', { case: true, inside: true }), 'openai')).toBeUndefined();

    expect(match(w('@Grok', { case: true, inside: true }), 'hi @Grok_bot')).toBe('@Grok');
    expect(match(w('@Grok', { case: true, inside: true }), 'hi @grok_bot')).toBeUndefined();
    expect(match(w('@Grok', { case: true, inside: true }), 'foo@Grok_bot.com')).toBeUndefined();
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

  it('catches patterns that throw at compile-time check or match time, marks them invalid, and skips them thereafter', async () => {
    // Throws "Maximum call stack size exceeded" during the empty-string check at compile time.
    const compileThrow = '/((?:a?){10000}){10000}/';
    const compiledBad = compileWord(compileThrow);
    expect(compiledBad.pattern).toBe(true);
    expect(compiledBad.regex).toBeUndefined();
    expect(compiledBad.error).toBe('Invalid pattern');
    expect(compiledBad.detail).toBeTruthy();
    expect(compileWords([compileThrow]).active).toBe(false);
    expect(() => matchWords(compileWords([compileThrow]), 'aaa')).not.toThrow();

    // Compiles cleanly, then throws when run against "b".
    const matchThrow = '/b((?:a?){10000}){10000}/';
    const solo = compileWords([matchThrow]);
    expect(solo.active).toBe(true);
    const badRegex = solo.entries[0]?.regex as RegExp;
    const spy = vi.spyOn(badRegex, 'test');

    expect(() => matchWords(solo, 'b')).not.toThrow();
    expect(matchWords(solo, 'b')).toBeUndefined();
    expect(solo.entries[0]?.regex).toBeUndefined();
    expect(solo.entries[0]?.error).toBe('Invalid pattern');
    expect(solo.entries[0]?.detail).toBeTruthy();
    expect(solo.active).toBe(false);
    // Skipped on subsequent calls without invoking the broken regex again.
    expect(spy).toHaveBeenCalledTimes(1);
    expect(matchWords(solo, 'b')).toBeUndefined();
    expect(spy).toHaveBeenCalledTimes(1);
    spy.mockRestore();

    // A later valid entry still matches even when an earlier pattern throws.
    const mixed = compileWords([matchThrow, 'b']);
    expect(matchWords(mixed, 'b')).toBe('b');
    expect(mixed.entries[0]?.error).toBe('Invalid pattern');
    expect(mixed.entries[0]?.regex).toBeUndefined();
    expect(mixed.active).toBe(true);

    // Through the live store, a match-time throw notifies listeners so the editor and features update.
    await updateWords(() => [w(matchThrow)]);
    const heard = vi.fn();
    const off = onWordsChanged(heard);
    expect(hasActiveWords()).toBe(true);
    expect(matchWords(getCompiledWords(), 'b')).toBeUndefined();
    expect(hasActiveWords()).toBe(false);
    expect(getCompiledWords().entries[0]?.error).toBe('Invalid pattern');
    await Promise.resolve();
    expect(heard).toHaveBeenCalledTimes(1);
    off();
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

    const many = Array.from({ length: 250 }, (_, i) => w(`word${i}`));
    expect(validWords(many)).toHaveLength(MAX_WORDS);
    expect(
      validWords([
        'MRR',
        ' MRR ',
        { text: 'MRR', case: true },
        '',
        null,
        { text: '  US  ', case: true },
        { text: 'coin', inside: true },
        { text: 'AI', case: true, inside: true },
        { text: 'plain', case: false, inside: 'yes' },
        { text: '/[bad/i', case: true, inside: true },
        { text: '   ', case: true },
      ]),
    ).toEqual([
      { text: 'MRR' },
      { text: 'US', case: true },
      { text: 'coin', inside: true },
      { text: 'AI', case: true, inside: true },
      { text: 'plain' },
      { text: '/[bad/i' },
    ]);
    expect(validWordEntry({ text: '  ok  ', case: true })).toEqual({ text: 'ok', case: true });
    expect(validWordEntry({ text: '/foo/i', case: true, inside: true })).toEqual({
      text: '/foo/i',
    });
    expect(validWordEntry('legacy')).toEqual({ text: 'legacy' });
    expect(validWordEntry(123)).toBeUndefined();
    expect(validWords('not an array')).toEqual([]);
  });

  it('compiles once per change, bumps version, and notifies listeners', async () => {
    const heard = vi.fn();
    const off = onWordsChanged(heard);
    const v0 = getCompiledWords().version;

    await updateWords(() => [w('MRR')]);
    expect(getWords()).toEqual([{ text: 'MRR' }]);
    expect(hasActiveWords()).toBe(true);
    const compiled1 = getCompiledWords();
    expect(compiled1.version).toBe(v0 + 1);
    expect(getCompiledWords()).toBe(compiled1);
    expect(heard).toHaveBeenCalledTimes(1);

    // No-op update does not bump version or notify.
    await updateWords((list) => [...list]);
    expect(getCompiledWords()).toBe(compiled1);
    expect(heard).toHaveBeenCalledTimes(1);

    // Updating an entry's options compiles a new version and notifies.
    await updateWords(() => [w('MRR', { case: true })]);
    expect(getWords()).toEqual([{ text: 'MRR', case: true }]);
    expect(getCompiledWords().version).toBe(v0 + 2);
    expect(heard).toHaveBeenCalledTimes(2);

    // Invalid-only list is not active.
    await updateWords(() => [w('/[bad/i'), w('/x*/')]);
    expect(hasActiveWords()).toBe(false);
    expect(getCompiledWords().version).toBe(v0 + 3);

    // Loads legacy string arrays and object arrays from storage.local.
    await chrome.storage.local.set({ words: ['alpha', '/beta/i'] });
    expect(await loadWords()).toEqual([{ text: 'alpha' }, { text: '/beta/i' }]);
    expect(getWords()).toEqual([{ text: 'alpha' }, { text: '/beta/i' }]);
    expect(hasActiveWords()).toBe(true);

    await chrome.storage.local.set({
      words: [
        { text: 'US', case: true },
        { text: 'coin', inside: true },
      ],
    });
    expect(await loadWords()).toEqual([
      { text: 'US', case: true },
      { text: 'coin', inside: true },
    ]);
    off();
  });

  it('replays updates against storage, reconciles outside changes mid-flight, and recovers from failed reads/writes', async () => {
    await loadWords();
    await updateWords(() => [w('alpha')]);
    // Another tab already wrote 'beta' (even in legacy string form) before this tab heard onChanged.
    await chrome.storage.local.set({ words: ['alpha', 'beta'] });
    expect(getWords()).toEqual([w('alpha')]);

    await updateWords((list) => [...list, w('gamma', { inside: true })]);
    expect(getWords()).toEqual([w('alpha'), w('beta'), w('gamma', { inside: true })]);
    expect((await chrome.storage.local.get('words')).words).toEqual([
      w('alpha'),
      w('beta'),
      w('gamma', { inside: true }),
    ]);

    // Outside storage change delivered while a local write is in flight is reconciled once at settle
    // (without replaying intermediate states to listeners).
    const onChanged = vi.mocked(chrome.storage.onChanged.addListener).mock.calls.at(-1)?.[0];
    const snapshots: (readonly WordEntry[])[] = [];
    const off = onWordsChanged(() => snapshots.push([...getWords()]));

    const realSet = chrome.storage.local.set;
    let releaseSet!: () => void;
    const setBlocked = new Promise<void>((resolve) => {
      releaseSet = resolve;
    });
    const setSpy = vi.spyOn(chrome.storage.local, 'set').mockImplementationOnce(async (items) => {
      await setBlocked;
      await realSet(items);
      const written = (items as { words: WordEntry[] }).words;
      // Simulate another tab writing 'outside' right after our set, delivering onChanged mid-flight.
      await realSet({ words: [...written, w('outside')] });
      onChanged?.({ words: { newValue: [...written, w('outside')] } }, 'local');
    });

    const p1 = updateWords((list) => [...list, w('delta')]);
    const p2 = updateWords((list) => [...list, w('epsilon')]);
    // Optimistic snapshots happened synchronously; neither set has finished yet.
    expect(snapshots).toEqual([
      [w('alpha'), w('beta'), w('gamma', { inside: true }), w('delta')],
      [w('alpha'), w('beta'), w('gamma', { inside: true }), w('delta'), w('epsilon')],
    ]);
    snapshots.length = 0;
    releaseSet();
    await Promise.all([p1, p2]);
    setSpy.mockRestore();
    // Listeners heard the final reconciled list once, never an intermediate one.
    expect(getWords()).toEqual([
      w('alpha'),
      w('beta'),
      w('gamma', { inside: true }),
      w('delta'),
      w('outside'),
      w('epsilon'),
    ]);
    expect(snapshots).toEqual([
      [w('alpha'), w('beta'), w('gamma', { inside: true }), w('delta'), w('outside'), w('epsilon')],
    ]);

    // Single write where another tab overwrites storage and fires onChanged right before settle:
    // the final reconciliation read catches it even though onChanged was deferred mid-flight.
    snapshots.length = 0;
    const setSpy2 = vi.spyOn(chrome.storage.local, 'set').mockImplementationOnce(async (items) => {
      await realSet(items);
      const after = [...(items as { words: WordEntry[] }).words, w('late')];
      await realSet({ words: after });
      onChanged?.({ words: { newValue: after } }, 'local');
    });
    await updateWords((list) => [...list, w('zeta')]);
    setSpy2.mockRestore();
    expect(getWords()).toEqual([
      w('alpha'),
      w('beta'),
      w('gamma', { inside: true }),
      w('delta'),
      w('outside'),
      w('epsilon'),
      w('zeta'),
      w('late'),
    ]);
    expect(snapshots).toEqual([
      [
        w('alpha'),
        w('beta'),
        w('gamma', { inside: true }),
        w('delta'),
        w('outside'),
        w('epsilon'),
        w('zeta'),
      ],
      [
        w('alpha'),
        w('beta'),
        w('gamma', { inside: true }),
        w('delta'),
        w('outside'),
        w('epsilon'),
        w('zeta'),
        w('late'),
      ],
    ]);

    // Known limit without a background writer: two tabs that both read before either writes lose one.
    await updateWords(() => [w('base')]);
    const getSpy = vi.spyOn(chrome.storage.local, 'get');
    let releaseRead!: () => void;
    const readBlocked = new Promise<void>((resolve) => {
      releaseRead = resolve;
    });
    getSpy.mockImplementationOnce(async () => {
      const value = { words: [w('base')] };
      await readBlocked;
      return value;
    });
    const overlapping = updateWords((list) => [...list, w('tabA')]);
    // Meanwhile tab B also read ['base'] and wrote ['base', 'tabB'] before tab A wrote.
    await realSet({ words: [w('base'), w('tabB')] });
    releaseRead();
    await overlapping;
    getSpy.mockRestore();
    expect(getWords()).toEqual([w('base'), w('tabA')]);

    // Failed write (e.g. failed Reset) reverts optimistic state to storage and keeps queue usable.
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const failSet = vi.spyOn(chrome.storage.local, 'set').mockRejectedValueOnce(new Error('quota'));
    await updateWords(() => []);
    failSet.mockRestore();
    expect(getWords()).toEqual([w('base'), w('tabA')]);

    // Failed read also reverts optimistic state, even if the recovery read fails too.
    const failGet = vi
      .spyOn(chrome.storage.local, 'get')
      .mockRejectedValueOnce(new Error('read 1'))
      .mockRejectedValueOnce(new Error('read 2'));
    await updateWords(() => [w('lost')]);
    failGet.mockRestore();
    expect(getWords()).toEqual([w('base'), w('tabA')]);

    // Next edit after failures succeeds cleanly.
    await updateWords((list) => [...list, w('recovered')]);
    expect(getWords()).toEqual([w('base'), w('tabA'), w('recovered')]);
    expect((await chrome.storage.local.get('words')).words).toEqual([
      w('base'),
      w('tabA'),
      w('recovered'),
    ]);

    errSpy.mockRestore();
    off();
  });
});
