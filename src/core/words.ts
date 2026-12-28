/**
 * The reader's word filters, kept on this device only (storage.local) and carried by
 * Export/Import/Reset. Plain entries match case-insensitively as whole words or phrases
 * (anywhere in scripts without spaces); `/pattern/flags` entries compile as JS regular
 * expressions with flags from `i`, `m`, `s`, `u`. An invalid pattern (or one that matches the
 * empty string) stays in the list so the editor can mark it, never matches, and never throws.
 */

export const MAX_WORDS = 200;
/** Measured in UTF-16 code units, matching `<input maxlength>`. */
export const MAX_WORD_LENGTH = 100;
const LABEL_LIMIT = 30;
const KEY = 'words';

/** Scripts written without spaces between words; plain entries match anywhere in them. */
const SPACELESS =
  '\\p{scx=Han}\\p{scx=Hiragana}\\p{scx=Katakana}\\p{scx=Thai}\\p{scx=Lao}\\p{scx=Khmer}\\p{scx=Myanmar}';
const SPACED_WORD = new RegExp(`^(?![${SPACELESS}])[\\p{L}\\p{M}\\p{N}]$`, 'u');
const HANDLE_CHAR = /^[A-Za-z0-9_]$/;
const LEFT_BOUND = `(?<!(?![${SPACELESS}])[\\p{L}\\p{M}\\p{N}])`;
const RIGHT_BOUND = `(?!(?![${SPACELESS}])[\\p{L}\\p{M}\\p{N}])`;
/** Blocks a plain entry from matching anywhere inside an `@handle` token. */
const NOT_IN_HANDLE = '(?<!@[A-Za-z0-9_]*)';
const HANDLE_LEFT = `(?<!(?![${SPACELESS}])[\\p{L}\\p{M}\\p{N}]|_)`;
const HANDLE_RIGHT = `(?!(?![${SPACELESS}])[\\p{L}\\p{M}\\p{N}]|_)`;

/** A `/source/flags` entry. Anything else (including `/s` with a single slash) is plain text. */
const PATTERN = /^\/(.*)\/([a-zA-Z]*)$/;
const ALLOWED_FLAGS = /^[imsu]*$/;
const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>' };

/**
 * Link addresses as X writes them: `t.co` shortlinks end after their alphanumeric slug, and any
 * other `http(s)://` link stops before punctuation/non-ASCII stuck to it (such as `—`).
 */
const LINK_URL =
  /https?:\/\/(?:t\.co\/[A-Za-z0-9]+|[A-Za-z0-9.-]+(?::\d+)?(?:\/[A-Za-z0-9\-._~:/?#[\]@!$&'*+,;=%]*)?)/gi;

/** Characters that break a line or bidi paragraph: tabs, newlines, form feed, NEL, U+001C–001F, U+2028/2029. */
// biome-ignore lint/suspicious/noControlCharactersInRegex: intentionally collapses C0/bidi paragraph separators
const LINE_BREAKS = /[\t\n\v\f\r\u001C-\u001F\u0085\u2028\u2029]+/g;
/** Remaining C0/C1 control characters and Unicode bidi directional controls. */
const CONTROLS = /[\p{Cc}\u061C\u200E\u200F\u202A-\u202E\u2066-\u2069]/gu;

export interface CompiledEntry {
  /** The entry as the reader wrote it. */
  raw: string;
  /** Whether the entry uses `/pattern/flags` syntax (whether or not it compiled). */
  pattern: boolean;
  /** Compiled matcher; undefined when a pattern is invalid or the entry is empty. */
  regex?: RegExp;
  /** Short label for why a pattern is invalid, shown in the editor. */
  error?: string;
  /** Optional longer detail for the invalid badge's tooltip. */
  detail?: string;
}

export interface CompiledWords {
  /** Increments on every list change so features can cache per-post verdicts per version. */
  readonly version: number;
  readonly entries: readonly CompiledEntry[];
  /** Whether at least one entry compiled and can match posts. */
  readonly active: boolean;
}

/** Cuts `text` to at most `max` UTF-16 code units without splitting a surrogate pair. */
function cutUtf16(text: string, max: number): string {
  if (text.length <= max) return text;
  const last = text.charCodeAt(max - 1);
  const end = last >= 0xd800 && last <= 0xdbff ? max - 1 : max;
  return text.slice(0, end);
}

/**
 * Collapses line breaks, strips control characters, caps at MAX_WORD_LENGTH UTF-16 units and trims
 * after cutting so validation is idempotent. Returns undefined for blank or non-strings.
 */
export function validWord(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const cleaned = raw
    .replace(LINE_BREAKS, ' ')
    .replace(/\p{Cc}/gu, '')
    .trim();
  if (!cleaned) return undefined;
  const cut = cutUtf16(cleaned, MAX_WORD_LENGTH).trim();
  return cut || undefined;
}

/** Keeps well-formed, unique entries from stored or imported data, up to MAX_WORDS. */
export function validWords(data: unknown): readonly string[] {
  if (!Array.isArray(data)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of data) {
    const entry = validWord(item);
    if (!entry || seen.has(entry)) continue;
    seen.add(entry);
    out.push(entry);
    if (out.length >= MAX_WORDS) break;
  }
  return out;
}

/** Normalizes NFC and maps curly right apostrophe to straight so `don't` and `don’t` match. */
const normalizePlain = (text: string) => text.normalize('NFC').replace(/\u2019/g, "'");

/** Compiles one entry into a RegExp, or records why a pattern is invalid. */
export function compileWord(raw: string): CompiledEntry {
  if (!raw) return { raw, pattern: false };
  const match = raw.match(PATTERN);
  if (match) {
    const [, source = '', flags = ''] = match;
    if (!source) {
      return { raw, pattern: true, error: 'Invalid pattern', detail: 'Pattern cannot be empty.' };
    }
    if (!ALLOWED_FLAGS.test(flags)) {
      return {
        raw,
        pattern: true,
        error: 'Invalid pattern',
        detail: 'Flags must be from i, m, s, u.',
      };
    }
    let regex: RegExp;
    try {
      regex = new RegExp(source, flags);
    } catch (error) {
      return {
        raw,
        pattern: true,
        error: 'Invalid pattern',
        detail: error instanceof Error ? error.message : 'Invalid pattern.',
      };
    }
    if (regex.test('')) {
      return {
        raw,
        pattern: true,
        error: 'Matches everything',
        detail: 'Patterns that match empty text are ignored.',
      };
    }
    return { raw, pattern: true, regex };
  }
  const normalized = normalizePlain(raw);
  const chars = [...normalized];
  const first = chars[0] ?? '';
  const last = chars.at(-1) ?? '';
  const body = normalized.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+');
  if (first === '@') {
    const right = HANDLE_CHAR.test(last) ? HANDLE_RIGHT : SPACED_WORD.test(last) ? RIGHT_BOUND : '';
    return { raw, pattern: false, regex: new RegExp(`${HANDLE_LEFT}${body}${right}`, 'iu') };
  }
  const notHandle = HANDLE_CHAR.test(first) ? NOT_IN_HANDLE : '';
  const left = SPACED_WORD.test(first) ? LEFT_BOUND : '';
  const right = SPACED_WORD.test(last) ? RIGHT_BOUND : '';
  return { raw, pattern: false, regex: new RegExp(`${notHandle}${left}${body}${right}`, 'iu') };
}

/** Compiles the whole list once for a given version. */
export function compileWords(entries: readonly string[], version = 0): CompiledWords {
  const compiled = entries.map(compileWord);
  return {
    version,
    entries: compiled,
    active: compiled.some((entry) => entry.regex !== undefined),
  };
}

/**
 * Prepares a post's text from X's API for matching: removes link addresses without swallowing
 * text stuck to them, decodes HTML entities X leaves in `full_text` / `note_tweet`, collapses
 * horizontal whitespace to single spaces while keeping line breaks for `/m` and `/s`, and trims.
 */
export function cleanPostText(text: string): string {
  return text
    .replace(/\r\n?/g, '\n')
    .replace(LINK_URL, ' ')
    .replace(/&(amp|lt|gt);/g, (_, name: string) => ENTITIES[name] ?? '')
    .replace(/[^\S\n]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .trim();
}

/** Returns the first matching entry as the reader wrote it, or undefined. */
export function matchWords(compiled: CompiledWords, text: string): string | undefined {
  if (!compiled.active || !text) return undefined;
  let plain: string | undefined;
  for (const entry of compiled.entries) {
    if (!entry.regex) continue;
    if (!entry.pattern && plain === undefined) plain = normalizePlain(text);
    const target = entry.pattern ? text : (plain ?? text);
    if (entry.regex.test(target)) return entry.raw;
  }
  return undefined;
}

/**
 * Formats a matched entry for display on X's page: one line with line/paragraph breaks and
 * control/bidi characters removed, cut at ~30 characters, and wrapped in Unicode isolates
 * (FSI…PDI) so right-to-left text cannot reorder the surrounding line.
 */
export function formatWordEntry(raw: string): string {
  const single = raw.replace(LINE_BREAKS, ' ').replace(CONTROLS, '').replace(/ +/g, ' ').trim();
  const chars = [...single];
  const cut = chars.length > LABEL_LIMIT ? `${chars.slice(0, LABEL_LIMIT - 1).join('')}…` : single;
  return `\u2068${cut}\u2069`;
}

let words: readonly string[] = [];
let compiled: CompiledWords = compileWords(words, 0);
const listeners = new Set<() => void>();
let listening = false;
let writeQueue: Promise<void> = Promise.resolve();
let pendingWrites = 0;

export const getWords = () => words;
export const getCompiledWords = () => compiled;
export const hasActiveWords = () => compiled.active;

function changed(next: readonly string[]) {
  words = next;
  compiled = compileWords(words, compiled.version + 1);
  for (const listener of listeners) listener();
}

export async function loadWords(): Promise<readonly string[]> {
  const data = await chrome.storage.local.get(KEY);
  words = validWords(data[KEY]);
  compiled = compileWords(words, compiled.version + 1);
  if (!listening) {
    listening = true;
    chrome.storage.onChanged.addListener((changes, area) => {
      // Other tabs' edits. Our own come back identical (or while our write queue is draining).
      if (area !== 'local' || !(KEY in changes) || pendingWrites > 0) return;
      const next = validWords(changes[KEY]?.newValue);
      if (JSON.stringify(next) !== JSON.stringify(words)) changed(next);
    });
  }
  return words;
}

/**
 * Applies a change in this tab right away, then replays it against whatever storage currently
 * holds (read → change → write) so concurrent edits in two tabs don't overwrite each other.
 */
export function updateWords(
  change: (current: readonly string[]) => readonly string[],
): Promise<void> {
  const optimistic = validWords(change(words));
  if (JSON.stringify(optimistic) !== JSON.stringify(words)) changed(optimistic);

  pendingWrites++;
  const task = writeQueue.then(async () => {
    try {
      const data = await chrome.storage.local.get(KEY);
      const current = validWords(data[KEY]);
      const next = validWords(change(current));
      await chrome.storage.local.set({ [KEY]: next });
      if (pendingWrites === 1 && JSON.stringify(next) !== JSON.stringify(words)) changed(next);
    } finally {
      pendingWrites--;
    }
  });
  writeQueue = task.catch((error) => console.error('[eleven] could not save word filters', error));
  return writeQueue;
}

export function onWordsChanged(callback: () => void) {
  listeners.add(callback);
  return () => listeners.delete(callback);
}
