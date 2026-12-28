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
    // Plain letters: must not touch letters or digits on either side.
    expect(match('MRR', 'growing MRR fast')).toBe('MRR');
    expect(match('MRR', 'MRR.')).toBe('MRR');
    expect(match('MRR', '(MRR)!')).toBe('MRR');
    expect(match('MRR', '#MRR')).toBe('MRR');
    expect(match('MRR', 'MRR-focused')).toBe('MRR');
    expect(match('MRR', '10kMRR')).toBeUndefined();
    expect(match('MRR', '100MRR')).toBeUndefined();
    expect(match('MRR', 'MRRs')).toBeUndefined();
    expect(match('MRR', 'MRR2026')).toBeUndefined();

    // Short word inside longer words.
    expect(match('ai', 'train daily said openai airdrop')).toBeUndefined();
    expect(match('ai', 'new AI model')).toBe('ai');
    expect(match('ai', 'AI’s impact')).toBe('ai');

    // Digits: must not touch digits or letters.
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
    // Adjacent non-ASCII letters still block a match.
    expect(match('a', 'aé')).toBeUndefined();
    expect(match('a', 'éa')).toBeUndefined();
    expect(match('a', 'aБ')).toBeUndefined();
    expect(match('café', 'cafés')).toBeUndefined();
    expect(match('café', 'decafé')).toBeUndefined();
    expect(match('café', 'café2')).toBeUndefined();
    expect(match('café', 'a café, please')).toBe('café');

    // Combining marks (NFD) belong to the letter: `cafe` must not match `café`, while `café` does.
    expect(match('cafe', 'cafe\u0301')).toBeUndefined();
    expect(match('café', 'cafe\u0301')).toBe('café');
  });

  it('needs no boundary on a side that is a symbol', () => {
    // Leading symbol, trailing letter: no left boundary, right boundary required.
    expect(match('$BTC', 'buy $BTC now')).toBe('$BTC');
    expect(match('$BTC', 'buy$BTC now')).toBe('$BTC');
    expect(match('$BTC', '($BTC)!')).toBe('$BTC');
    expect(match('$BTC', '$BTCE')).toBeUndefined();
    expect(match('$BTC', '$BTC2')).toBeUndefined();

    expect(match('#ad', 'great product #ad')).toBe('#ad');
    expect(match('#ad', 'product#ad')).toBe('#ad');
    expect(match('#ad', '#ads')).toBeUndefined();
    expect(match('#ad', '#advertising')).toBeUndefined();

    // Leading letter, trailing symbol: left boundary required, no right boundary.
    expect(match('C++', 'learning C++ today')).toBe('C++');
    expect(match('C++', 'C++20 features')).toBe('C++');
    expect(match('C++', 'ABC++')).toBeUndefined();
    expect(match('C++', '2C++')).toBeUndefined();

    expect(match('100%', '100% legit')).toBe('100%');
    expect(match('100%', '100%real')).toBe('100%');
    expect(match('100%', '2100%')).toBeUndefined();

    // Both sides symbols: matches anywhere.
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
    // Single slash is plain text, not an unclosed regex.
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
    // Chinese (Han)
    expect(match('加密货币', '这是一个加密货币广告')).toBe('加密货币');
    expect(match('加密货币', 'abc加密货币xyz')).toBe('加密货币');

    // Japanese (Kanji, Hiragana, Katakana including prolonged sound mark ー)
    expect(match('仮想通貨', '今日は仮想通貨が話題')).toBe('仮想通貨');
    expect(match('すごい', 'これはすごいですね')).toBe('すごい');
    expect(match('ビットコイン', '最新のビットコイン価格')).toBe('ビットコイン');
    expect(match('ユーザー', '新規ユーザー登録')).toBe('ユーザー');

    // Thai (including combining vowel/tone marks)
    expect(match('คริปโต', 'ข่าวคริปโตวันนี้')).toBe('คริปโต');
    expect(match('ข่าว', 'อ่านข่าววันนี้')).toBe('ข่าว');

    // Latin words embedded in spaceless text without spaces around them
    expect(match('AI', '最新のAIニュース')).toBe('AI');
    expect(match('BTC', '今天BTC涨了')).toBe('BTC');
    expect(match('AI', 'ข่าวAIวันนี้')).toBe('AI');
    // Still blocked when touching another Latin letter or digit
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
      expect(entry.error, raw).toBeTruthy();
      expect(() => match(raw, 'foo bar everything')).not.toThrow();
      expect(match(raw, 'foo bar everything'), raw).toBeUndefined();
    }
    expect(compileWords(bad).active).toBe(false);
  });

  it('returns the first matching entry in list order, skipping invalid patterns', () => {
    const compiled = compileWords(['/[broken/i', 'first', 'second']);
    expect(compiled.active).toBe(true);
    expect(matchWords(compiled, 'second and first')).toBe('first');
    expect(matchWords(compiled, 'only second')).toBe('second');
  });
});

describe('cleanPostText', () => {
  it('strips link addresses, decodes HTML entities, and removes leading reply handles on replies', () => {
    expect(cleanPostText('check https://t.co/mrr123 out')).toBe('check   out');
    expect(cleanPostText('AT&amp;T &lt;news&gt;')).toBe('AT&T <news>');
    expect(cleanPostText('@mrr_bot @other great point', true)).toBe('great point');
    expect(cleanPostText('@mrr_bot', true)).toBe('');
    expect(cleanPostText('@mrr_bot is here', false)).toBe('@mrr_bot is here');
  });

  it('prevents link addresses and HTML entity names from falsely matching', () => {
    expect(match('co', cleanPostText('cute cat https://t.co/abc123'))).toBeUndefined();
    expect(match('mrr', cleanPostText('read this https://example.com/mrr'))).toBeUndefined();
    expect(match('amp', cleanPostText('cats &amp; dogs'))).toBeUndefined();
    expect(match('AT&T', cleanPostText('AT&amp;T deal'))).toBe('AT&T');
    expect(match('mrr', cleanPostText('@mrr great point', true))).toBeUndefined();
  });
});

describe('formatWordEntry', () => {
  it('wraps entries in Unicode isolates and cuts long entries cleanly', () => {
    expect(formatWordEntry('MRR')).toBe('\u2068MRR\u2069');
    expect(formatWordEntry('مرحبا')).toBe('\u2068مرحبا\u2069');
    expect(formatWordEntry('a'.repeat(30))).toBe(`\u2068${'a'.repeat(30)}\u2069`);
    expect(formatWordEntry('a'.repeat(31))).toBe(`\u2068${'a'.repeat(29)}…\u2069`);
    // Keeps emoji code points intact when slicing.
    const emojis = formatWordEntry('🚀'.repeat(35));
    expect(emojis).toBe(`\u2068${'🚀'.repeat(29)}…\u2069`);
    // Collapses newlines and strips bidi control chars that could escape isolation.
    expect(formatWordEntry('line 1\nline 2')).toBe('\u2068line 1 line 2\u2069');
    expect(formatWordEntry('a\u2069\u202Eb')).toBe('\u2068ab\u2069');
  });
});

describe('validation and storage', () => {
  afterEach(() => {
    updateWords(() => []);
    (chrome.storage.local as unknown as { clear(): void }).clear();
  });

  it('trims, deduplicates, caps entry length at 100 and list size at 200', () => {
    expect(validWord('  MRR  ')).toBe('MRR');
    expect(validWord('   ')).toBeUndefined();
    expect(validWord(42)).toBeUndefined();
    expect(validWord('a\nb')).toBe('a b');
    expect([...(validWord('x'.repeat(150)) ?? '')]).toHaveLength(MAX_WORD_LENGTH);
    expect([...(validWord('🚀'.repeat(120)) ?? '')]).toHaveLength(MAX_WORD_LENGTH);

    const many = Array.from({ length: 250 }, (_, i) => `word${i}`);
    expect(validWords(many)).toHaveLength(MAX_WORDS);
    expect(validWords(['MRR', ' MRR ', '', null, '/[bad/i'])).toEqual(['MRR', '/[bad/i']);
    expect(validWords('not an array')).toEqual([]);
  });

  it('compiles once per change, bumps version, and notifies listeners', async () => {
    const heard = vi.fn();
    const off = onWordsChanged(heard);
    const v0 = getCompiledWords().version;

    updateWords(() => ['MRR']);
    expect(getWords()).toEqual(['MRR']);
    expect(hasActiveWords()).toBe(true);
    const compiled1 = getCompiledWords();
    expect(compiled1.version).toBe(v0 + 1);
    expect(getCompiledWords()).toBe(compiled1);
    expect(heard).toHaveBeenCalledTimes(1);

    // No-op update does not bump version or notify.
    updateWords((list) => [...list]);
    expect(getCompiledWords()).toBe(compiled1);
    expect(heard).toHaveBeenCalledTimes(1);

    // Invalid-only list is not active.
    updateWords(() => ['/[bad/i']);
    expect(hasActiveWords()).toBe(false);
    expect(getCompiledWords().version).toBe(v0 + 2);

    // Loads from storage.local.
    await chrome.storage.local.set({ words: ['alpha', '/beta/i'] });
    expect(await loadWords()).toEqual(['alpha', '/beta/i']);
    expect(getWords()).toEqual(['alpha', '/beta/i']);
    expect(hasActiveWords()).toBe(true);
    off();
  });
});
