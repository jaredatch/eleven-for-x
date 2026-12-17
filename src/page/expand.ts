// Long posts arrive with a preview (about 280 characters, in `legacy.full_text`) and the whole
// text beside it (`note_tweet`); X shows the preview and a "Show more". When the whole text is
// only a little longer, this moves it into the preview's place before X reads the response, so
// X draws the post in full as an ordinary one. Nothing is sent to X and nothing is clicked.
//
// Anything unexpected leaves the post exactly as X sent it: the worst case is a "Show more".

type Json = Record<string, unknown>;

const obj = (v: unknown): Json | undefined =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Json) : undefined;
const filled = (v: unknown) => Array.isArray(v) && v.length > 0;

/** What a line break costs in characters: it ends a line about half way along, on average. */
const LINE_BREAK = 30;

/** How much room text takes: its characters, with line breaks counted as the space they leave. */
function textSize(text: string): number {
  let size = 0;
  for (const char of text) size += char === '\n' ? LINE_BREAK : 1;
  return size;
}

/** The handles of everyone a reply answers, which X puts in front of the preview's text. */
const REPLY_HANDLES = /^(?:@\w+ )+$/;

/** A whole text's links, mentions and tags, moved along by `by`; undefined if any can't be. */
function shiftEntities(entities: Json, by: number): Json | undefined {
  const shifted: Json = {};
  for (const [kind, list] of Object.entries(entities)) {
    if (!Array.isArray(list)) return undefined;
    const moved: Json[] = [];
    for (const item of list.map(obj)) {
      const at = item?.indices;
      if (!Array.isArray(at) || !at.every((n) => typeof n === 'number')) return undefined;
      moved.push({ ...item, indices: at.map((n: number) => n + by) });
    }
    shifted[kind] = moved;
  }
  return shifted;
}

/** Puts a post's whole text where its preview was. Returns whether it did. */
function expand(tweet: Json, limit: number): boolean {
  const legacy = obj(tweet.legacy);
  const holder = obj(tweet.note_tweet);
  const note = obj(obj(holder?.note_tweet_results)?.result);
  const full = note?.text;
  const preview = legacy?.full_text;
  const range = legacy?.display_text_range;
  const entitySet = obj(note?.entity_set);
  if (!legacy || !note || !entitySet) return false;
  if (typeof full !== 'string' || typeof preview !== 'string') return false;
  if (!Array.isArray(range)) return false;
  const [start, end] = range;
  if (typeof start !== 'number' || typeof end !== 'number') return false;
  // Bold, italics and pictures between paragraphs only exist in the long form.
  if (filled(obj(note.richtext)?.richtext_tags) || filled(note.richtext_tags)) return false;
  if (filled(obj(note.media)?.inline_media) || filled(note.inline_media)) return false;

  // X counts in code points, not UTF-16 units.
  const chars = [...preview];
  const shown = chars.slice(start, end).join('');
  if (!full.startsWith(shown.slice(0, 80))) return false;
  if (textSize(full) > textSize(shown) * limit) return false;

  // A reply's preview starts with handles that aren't drawn (the visible range begins after them)
  // and that the whole text leaves out. They stay in front, and the whole text's entities move.
  const handles = chars.slice(0, start).join('');
  if (start !== 0 && !REPLY_HANDLES.test(handles)) return false;
  const entities = start === 0 ? { ...entitySet } : shiftEntities(entitySet, start);
  if (!entities) return false;

  // Attached media is a link after the visible text, which every media entity points at.
  const legacyEntities = obj(legacy.entities) ?? {};
  const media = [legacyEntities.media, obj(legacy.extended_entities)?.media].flatMap((list) =>
    Array.isArray(list) ? list.map(obj) : [],
  );
  const link = media[0]?.url;
  if (media.length && (typeof link !== 'string' || media.some((m) => m?.url !== link))) {
    return false;
  }
  if (start !== 0) {
    const mentions = Array.isArray(legacyEntities.user_mentions)
      ? legacyEntities.user_mentions.filter((mention) => {
          const at = obj(mention)?.indices;
          return Array.isArray(at) && at[1] <= start;
        })
      : [];
    const typed = Array.isArray(entities.user_mentions) ? entities.user_mentions : [];
    entities.user_mentions = [...mentions, ...typed];
  }
  const length = start + [...full].length;
  if (typeof link === 'string') {
    for (const item of media) if (item) item.indices = [length + 1, length + 1 + [...link].length];
  }

  legacy.full_text = typeof link === 'string' ? `${handles}${full} ${link}` : handles + full;
  legacy.display_text_range = [start, length];
  legacy.entities = { ...legacyEntities, ...entities };
  if (legacyEntities.media) (legacy.entities as Json).media = legacyEntities.media;
  delete tweet.note_tweet;
  return true;
}

/**
 * Expands, in place, every post in a timeline response whose whole text is at most `limit`
 * times its preview. A quoted post keeps its preview. Returns how many were expanded.
 */
export function expandPosts(response: unknown, limit: number): number {
  let count = 0;
  const stack: unknown[] = [response];
  while (stack.length) {
    const value = stack.pop();
    if (Array.isArray(value)) {
      stack.push(...value);
      continue;
    }
    const o = obj(value);
    if (!o) continue;
    for (const [key, child] of Object.entries(o)) {
      if (key !== 'quoted_status_result') stack.push(child);
    }
    if (o.note_tweet && o.legacy && expand(o, limit)) count++;
  }
  return count;
}
