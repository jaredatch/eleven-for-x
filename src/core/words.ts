/**
 * The reader's word filters, kept on this device only (storage.local) and carried by
 * Export/Import/Reset. Each entry is `{ text, case?, inside? }`; stored or imported strings
 * from earlier dev builds read as `{ text }`. By default an entry matches whole words or phrases
 * in any case (anywhere in scripts without spaces, and never inside an @handle unless it begins
 * with `@`). `case: true` matches capitals exactly; `inside: true` also matches inside longer
 * words. As a quiet extra, `/pattern/flags` entries compile as JS regular expressions.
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
const HANDLE_LEFT = `(?<!(?![${SPACELESS}])[\\p{L}\\p{M}\\p{N}]|_)`;
const HANDLE_RIGHT = `(?!(?![${SPACELESS}])[\\p{L}\\p{M}\\p{N}]|_)`;
/** ASCII `@handle` tokens; replaced once per text with NUL so plain entries never match in them. */
const HANDLE_TOKEN = /@[A-Za-z0-9_]+/g;

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>' };

/**
 * X rewrites every link in a post's text to `https://t.co/<alphanumeric>`. Stop before another
 * `http(s)://t.co/` so back-to-back t.co links are both removed. ASCII letters or digits stuck
 * directly to the end of a t.co link with no separator are consumed with it.
 */
const TCO_URL = /https?:\/\/t\.co\/(?:(?!https?:\/\/t\.co\/)[A-Za-z0-9])+/gi;

/** Characters that break a line or bidi paragraph: tabs, newlines, form feed, NEL, U+001C–001F, U+2028/2029. */
// biome-ignore lint/suspicious/noControlCharactersInRegex: intentionally collapses C0/bidi paragraph separators
const LINE_BREAKS = /[\t\n\v\f\r\u001C-\u001F\u0085\u2028\u2029]+/g;
/** Remaining C0/C1 control characters and Unicode bidi directional controls. */
const CONTROLS = /[\p{Cc}\u061C\u200E\u200F\u202A-\u202E\u2066-\u2069]/gu;

export interface WordEntry {
  text: string;
  /** Match capitals exactly (default: any case). */
  case?: true;
  /** Also match inside longer words (default: whole words or phrases only). */
  inside?: true;
}

export type EntryKind = 'pattern' | 'handle' | 'plain';

export interface CompiledEntry {
  /** The stored entry (text and matching options). */
  entry: WordEntry;
  /** The entry text as the reader wrote it. */
  raw: string;
  /** Whether the entry uses `/pattern/flags` syntax (whether or not it compiled). */
  pattern: boolean;
  /** Which form of the text this entry matches against. */
  kind: EntryKind;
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

// ---- Quiet extra: /pattern/flags entries (kept in one place so cutting regex is a deletion) ----
/** A `/source/flags` entry. Anything else (including `/s` with a single slash) is plain text. */
const PATTERN = /^\/(.*)\/([a-zA-Z]*)$/;
const ALLOWED_FLAGS = /^[imsu]*$/;

const isPatternText = (text: string): boolean => PATTERN.test(text);

function compilePattern(raw: string): CompiledEntry | undefined {
  const match = raw.match(PATTERN);
  if (!match) return undefined;
  const entry: WordEntry = { text: raw };
  const [, source = '', flags = ''] = match;
  if (!source) {
    return {
      entry,
      raw,
      pattern: true,
      kind: 'pattern',
      error: 'Invalid pattern',
      detail: 'Pattern cannot be empty.',
    };
  }
  if (!ALLOWED_FLAGS.test(flags)) {
    return {
      entry,
      raw,
      pattern: true,
      kind: 'pattern',
      error: 'Invalid pattern',
      detail: 'Flags must be from i, m, s, u.',
    };
  }
  let regex: RegExp;
  try {
    regex = new RegExp(source, flags);
  } catch (error) {
    return {
      entry,
      raw,
      pattern: true,
      kind: 'pattern',
      error: 'Invalid pattern',
      detail: error instanceof Error ? error.message : 'Invalid pattern.',
    };
  }
  let matchesEmpty: boolean;
  try {
    matchesEmpty = regex.test('');
  } catch (error) {
    return {
      entry,
      raw,
      pattern: true,
      kind: 'pattern',
      error: 'Invalid pattern',
      detail: error instanceof Error ? error.message : 'Pattern could not be run.',
    };
  }
  if (matchesEmpty) {
    return {
      entry,
      raw,
      pattern: true,
      kind: 'pattern',
      error: 'Matches everything',
      detail: 'Patterns that match empty text are ignored.',
    };
  }
  return { entry, raw, pattern: true, kind: 'pattern', regex };
}

function testPattern(entry: CompiledEntry, text: string, onInvalid: () => void): boolean {
  if (!entry.regex) return false;
  try {
    return entry.regex.test(text);
  } catch (error) {
    entry.regex = undefined;
    entry.error = 'Invalid pattern';
    entry.detail = error instanceof Error ? error.message : 'Pattern could not be run.';
    onInvalid();
    return false;
  }
}
// ---- End /pattern/flags ----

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

/**
 * Validates one stored or imported word filter entry. Bare strings (from earlier dev builds)
 * read as `{ text }`; only `case: true` and `inside: true` are kept, and never on pattern entries.
 */
export function validWordEntry(raw: unknown): WordEntry | undefined {
  if (typeof raw === 'string') {
    const text = validWord(raw);
    return text ? { text } : undefined;
  }
  if (!raw || typeof raw !== 'object') return undefined;
  const obj = raw as { text?: unknown; case?: unknown; inside?: unknown };
  const text = validWord(obj.text);
  if (!text) return undefined;
  const entry: WordEntry = { text };
  if (!isPatternText(text)) {
    if (obj.case === true) entry.case = true;
    if (obj.inside === true) entry.inside = true;
  }
  return entry;
}

/** Keeps well-formed, unique entries (by text) from stored or imported data, up to MAX_WORDS. */
export function validWords(data: unknown): readonly WordEntry[] {
  if (!Array.isArray(data)) return [];
  const seen = new Set<string>();
  const out: WordEntry[] = [];
  for (const item of data) {
    const entry = validWordEntry(item);
    if (!entry || seen.has(entry.text)) continue;
    seen.add(entry.text);
    out.push(entry);
    if (out.length >= MAX_WORDS) break;
  }
  return out;
}

/** Normalizes NFC and maps curly right apostrophe to straight so `don't` and `don’t` match. */
const normalizePlain = (text: string) => text.normalize('NFC').replace(/\u2019/g, "'");

/**
 * Replaces every `@handle` token in `text` with `\0` (NUL) in a single linear pass so plain
 * entries never match inside or across a handle, while text immediately following a handle with no
 * space (such as CJK after `@alice`) still matches.
 */
export const stripHandles = (text: string): string => text.replace(HANDLE_TOKEN, '\0');

/** Compiles one entry into a RegExp, or records why a pattern is invalid. */
export function compileWord(input: WordEntry | string): CompiledEntry {
  const entry: WordEntry = typeof input === 'string' ? { text: input } : input;
  const raw = entry.text;
  if (!raw) return { entry, raw, pattern: false, kind: 'plain' };

  const pattern = compilePattern(raw);
  if (pattern) return pattern;

  const flags = entry.case ? 'u' : 'iu';
  const normalized = normalizePlain(raw);
  const chars = [...normalized];
  const first = chars[0] ?? '';
  const last = chars.at(-1) ?? '';
  const body = normalized.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+');
  if (first === '@' && HANDLE_CHAR.test(chars[1] ?? '')) {
    const right = entry.inside
      ? ''
      : HANDLE_CHAR.test(last)
        ? HANDLE_RIGHT
        : SPACED_WORD.test(last)
          ? RIGHT_BOUND
          : '';
    return {
      entry,
      raw,
      pattern: false,
      kind: 'handle',
      regex: new RegExp(`${HANDLE_LEFT}${body}${right}`, flags),
    };
  }
  const left = !entry.inside && SPACED_WORD.test(first) ? LEFT_BOUND : '';
  const right = !entry.inside && SPACED_WORD.test(last) ? RIGHT_BOUND : '';
  return {
    entry,
    raw,
    pattern: false,
    kind: 'plain',
    regex: new RegExp(`${left}${body}${right}`, flags),
  };
}

/** Compiles the whole list once for a given version. */
export function compileWords(entries: readonly (WordEntry | string)[], version = 0): CompiledWords {
  const compiled = entries.map(compileWord);
  return {
    version,
    entries: compiled,
    active: compiled.some((entry) => entry.regex !== undefined),
  };
}

/**
 * Prepares a post's text from X's API for matching: removes `t.co` links (X rewrites every link in
 * a post to `t.co`), decodes HTML entities X leaves in `full_text` / `note_tweet`, collapses
 * horizontal whitespace to single spaces while keeping line breaks for `/m` and `/s`, and trims.
 */
export function cleanPostText(text: string): string {
  return text
    .replace(/\r\n?/g, '\n')
    .replace(TCO_URL, ' ')
    .replace(/&(amp|lt|gt);/g, (_, name: string) => ENTITIES[name] ?? '')
    .replace(/[^\S\n]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .trim();
}

/** Returns the first matching entry as the reader wrote it, or undefined. */
export function matchWords(compiledList: CompiledWords, text: string): string | undefined {
  if (!compiledList.active || !text) return undefined;
  let plain: string | undefined;
  let noHandles: string | undefined;
  for (const entry of compiledList.entries) {
    if (!entry.regex) continue;
    if (entry.kind === 'pattern') {
      if (testPattern(entry, text, () => invalidatePattern(compiledList))) return entry.raw;
      continue;
    }
    if (plain === undefined) plain = normalizePlain(text);
    let target = plain;
    if (entry.kind !== 'handle') {
      if (noHandles === undefined) noHandles = stripHandles(plain);
      target = noHandles;
    }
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

let words: readonly WordEntry[] = [];
/** Last list confirmed in storage, used to revert if both a write and its recovery read fail. */
let confirmed: readonly WordEntry[] = [];
let compiled: CompiledWords = compileWords(words, 0);
const listeners = new Set<() => void>();
let listening = false;
let writeQueue: Promise<void> = Promise.resolve();
let pendingWrites = 0;

export const getWords = () => words;
export const getCompiledWords = () => compiled;
export const hasActiveWords = () => compiled.active;

function changed(next: readonly WordEntry[]) {
  words = next;
  compiled = compileWords(words, compiled.version + 1);
  for (const listener of listeners) listener();
}

function invalidatePattern(target: CompiledWords) {
  const mutable = target as { active: boolean; version: number };
  mutable.active = target.entries.some((entry) => entry.regex !== undefined);
  mutable.version += 1;
  if (target === compiled) {
    queueMicrotask(() => {
      if (target === compiled) for (const listener of listeners) listener();
    });
  }
}

export async function loadWords(): Promise<readonly WordEntry[]> {
  const data = await chrome.storage.local.get(KEY);
  const next = validWords(data[KEY]);
  words = next;
  confirmed = next;
  compiled = compileWords(words, compiled.version + 1);
  if (!listening) {
    listening = true;
    chrome.storage.onChanged.addListener((changes, area) => {
      // While a local write is in flight, defer to the queue's final read so intermediate lists
      // are never replayed; once idle, apply another tab's edit immediately.
      if (area !== 'local' || !(KEY in changes) || pendingWrites > 0) return;
      const updated = validWords(changes[KEY]?.newValue);
      confirmed = updated;
      if (JSON.stringify(updated) !== JSON.stringify(words)) changed(updated);
    });
  }
  return words;
}

/**
 * Applies a change in this tab right away, then replays it against storage (`get` → `change` →
 * `set`) in a per-tab queue. This picks up edits another tab already wrote before `onChanged`
 * arrived, though two tabs that both read before either writes can still lose one edit (without
 * a background writer there is no cross-tab lock).
 *
 * After the last queued operation settles (success or failure), storage is read once more so this
 * tab's copy matches storage — picking up outside changes delivered mid-flight or reverting a
 * failed write — and listeners are told once if the final list differs.
 */
export function updateWords(
  change: (current: readonly WordEntry[]) => readonly WordEntry[],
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
      confirmed = next;
    } catch (error) {
      console.error('[eleven] could not save word filters', error);
    } finally {
      let reconcile: readonly WordEntry[] | undefined;
      if (pendingWrites === 1) {
        try {
          const data = await chrome.storage.local.get(KEY);
          confirmed = validWords(data[KEY]);
          if (pendingWrites === 1) reconcile = confirmed;
        } catch (error) {
          console.error('[eleven] could not read word filters', error);
          if (pendingWrites === 1) reconcile = confirmed;
        }
      }
      pendingWrites--;
      if (reconcile && JSON.stringify(reconcile) !== JSON.stringify(words)) changed(reconcile);
    }
  });
  writeQueue = task;
  return task;
}

export function onWordsChanged(callback: () => void) {
  listeners.add(callback);
  return () => listeners.delete(callback);
}
