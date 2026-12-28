/**
 * The reader's word filters, kept on this device only (storage.local) and carried by
 * Export/Import/Reset. Plain entries match case-insensitively as whole words or phrases
 * (anywhere in scripts without spaces); `/pattern/flags` entries compile as JS regular
 * expressions with flags from `i`, `m`, `s`, `u`. An invalid pattern stays in the list so
 * the editor can mark it, never matches, and never throws.
 */

export const MAX_WORDS = 200;
export const MAX_WORD_LENGTH = 100;
const LABEL_LIMIT = 30;
const KEY = 'words';

/** Scripts written without spaces between words; plain entries match anywhere in them. */
const SPACELESS =
  '\\p{scx=Han}\\p{scx=Hiragana}\\p{scx=Katakana}\\p{scx=Thai}\\p{scx=Lao}\\p{scx=Khmer}\\p{scx=Myanmar}';
const SPACED_WORD = new RegExp(`^(?![${SPACELESS}])[\\p{L}\\p{M}\\p{N}]$`, 'u');
const LEFT_BOUND = `(?<!(?![${SPACELESS}])[\\p{L}\\p{M}\\p{N}])`;
const RIGHT_BOUND = `(?!(?![${SPACELESS}])[\\p{L}\\p{M}\\p{N}])`;

/** A `/source/flags` entry. Anything else (including `/s` with a single slash) is plain text. */
const PATTERN = /^\/(.*)\/([a-zA-Z]*)$/;
const ALLOWED_FLAGS = /^[imsu]*$/;
const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>' };

export interface CompiledEntry {
  /** The entry as the reader wrote it. */
  raw: string;
  /** Whether the entry uses `/pattern/flags` syntax (whether or not it compiled). */
  pattern: boolean;
  /** Compiled matcher; undefined when a pattern is invalid or the entry is empty. */
  regex?: RegExp;
  /** Reason a pattern failed to compile, for the editor. */
  error?: string;
}

export interface CompiledWords {
  /** Increments on every list change so features can cache per-post verdicts per version. */
  readonly version: number;
  readonly entries: readonly CompiledEntry[];
  /** Whether at least one entry compiled and can match posts. */
  readonly active: boolean;
}

/** Trims, collapses line breaks and caps length; returns undefined for blank or non-strings. */
export function validWord(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.replace(/[\r\n\u2028\u2029]+/g, ' ').trim();
  if (!trimmed) return undefined;
  const chars = [...trimmed];
  return chars.length > MAX_WORD_LENGTH ? chars.slice(0, MAX_WORD_LENGTH).join('') : trimmed;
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

/** Compiles one entry into a RegExp, or records why a pattern is invalid. */
export function compileWord(raw: string): CompiledEntry {
  if (!raw) return { raw, pattern: false };
  const match = raw.match(PATTERN);
  if (match) {
    const [, source = '', flags = ''] = match;
    if (!source) return { raw, pattern: true, error: 'Pattern cannot be empty.' };
    if (!ALLOWED_FLAGS.test(flags)) {
      return { raw, pattern: true, error: 'Flags must be from i, m, s, u.' };
    }
    try {
      return { raw, pattern: true, regex: new RegExp(source, flags) };
    } catch (error) {
      return {
        raw,
        pattern: true,
        error: error instanceof Error ? error.message : 'Invalid pattern.',
      };
    }
  }
  const normalized = raw.normalize('NFC');
  const chars = [...normalized];
  const first = chars[0] ?? '';
  const last = chars.at(-1) ?? '';
  const body = normalized.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+');
  const left = SPACED_WORD.test(first) ? LEFT_BOUND : '';
  const right = SPACED_WORD.test(last) ? RIGHT_BOUND : '';
  return { raw, pattern: false, regex: new RegExp(`${left}${body}${right}`, 'iu') };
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
 * Prepares a post's text from X's API for matching: drops link addresses (`https://t.co/…`),
 * decodes HTML entities X leaves in `full_text` / `note_tweet`, and on replies drops the leading
 * `@handle` list X prepends outside the visible text.
 */
export function cleanPostText(text: string, isReply = false): string {
  let out = text;
  if (isReply) out = out.replace(/^(?:@\w+(?:\s+|$))+/, '');
  return out
    .replace(/https?:\/\/\S+/gi, ' ')
    .replace(/&(amp|lt|gt);/g, (_, name: string) => ENTITIES[name] ?? '');
}

/** Returns the first matching entry as the reader wrote it, or undefined. */
export function matchWords(compiled: CompiledWords, text: string): string | undefined {
  if (!compiled.active || !text) return undefined;
  let nfc: string | undefined;
  for (const entry of compiled.entries) {
    if (!entry.regex) continue;
    if (!entry.pattern && nfc === undefined) nfc = text.normalize('NFC');
    const target = entry.pattern ? text : (nfc ?? text);
    if (entry.regex.test(target)) return entry.raw;
  }
  return undefined;
}

/**
 * Formats a matched entry for display on X's page: one line, cut at ~30 characters, and wrapped
 * in Unicode isolates (FSI…PDI) so right-to-left text cannot reorder the surrounding line.
 */
export function formatWordEntry(raw: string): string {
  const single = raw
    .replace(/[\r\n\u2028\u2029]+/g, ' ')
    .replace(/[\u202A-\u202E\u2066-\u2069]/g, '')
    .trim();
  const chars = [...single];
  const cut = chars.length > LABEL_LIMIT ? `${chars.slice(0, LABEL_LIMIT - 1).join('')}…` : single;
  return `\u2068${cut}\u2069`;
}

let words: readonly string[] = [];
let compiled: CompiledWords = compileWords(words, 0);
const listeners = new Set<() => void>();
let listening = false;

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
      // Other tabs' edits. Our own come back identical and change nothing.
      if (area !== 'local' || !(KEY in changes)) return;
      const next = validWords(changes[KEY]?.newValue);
      if (JSON.stringify(next) !== JSON.stringify(words)) changed(next);
    });
  }
  return words;
}

/** Applies a change in this tab right away and saves it. */
export function updateWords(change: (current: readonly string[]) => readonly string[]) {
  const next = validWords(change(words));
  if (JSON.stringify(next) !== JSON.stringify(words)) changed(next);
  chrome.storage.local
    .set({ [KEY]: words })
    .catch((error) => console.error('[eleven] could not save word filters', error));
}

export function onWordsChanged(callback: () => void) {
  listeners.add(callback);
  return () => listeners.delete(callback);
}
