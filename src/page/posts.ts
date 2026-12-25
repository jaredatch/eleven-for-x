// Posts as X's responses describe them, kept in full for "Copy as Markdown" (core/markdown.ts):
// the whole text with its links, media, link card, quoted post, Community Note, counts, and an
// article's body. Read from what X already loaded; nothing is requested and nothing is clicked.

import {
  fileName,
  formatArticle,
  formatPost,
  formatReplies,
  formatThread,
  type MarkdownKind,
  type Post,
  type PostArticle,
  type PostCard,
  type PostMedia,
  type ReplyThread,
} from '../core/markdown.ts';

type Json = Record<string, unknown>;

const obj = (v: unknown): Json | undefined =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Json) : undefined;
const str = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined);
const num = (v: unknown): number | undefined => (typeof v === 'number' ? v : undefined);
const list = (v: unknown): Json[] =>
  Array.isArray(v) ? v.map(obj).filter((item) => item !== undefined) : [];

function unwrap(result: unknown): Json | undefined {
  const o = obj(result);
  return o?.__typename === 'TweetWithVisibilityResults' ? obj(o.tweet) : o;
}

/** X escapes these three in a post's text; the positions of its links count the escaped form. */
const unescaped = (text: string) =>
  text.replace(/&(amp|lt|gt);/g, (_, name: string) => ({ amp: '&', lt: '<', gt: '>' })[name] ?? '');

/** A link's label and address, with nothing that would end either early. */
const link = (label: string, url: string) =>
  `[${label.replace(/[[\]]/g, '\\$&')}](${url.replace(/[()\s]/g, encodeURIComponent)})`;

interface Span {
  from: number;
  to: number;
  /** What replaces the span; undefined wraps it in `mark` instead. */
  text?: string;
  mark?: string;
}

/**
 * Text with some spans replaced (links, mentions) and some wrapped (bold, italic). `chars` is
 * whatever unit the positions count in: code points for a post, UTF-16 units for an article.
 */
function render(chars: string[], spans: Span[], from = 0, to = chars.length): string {
  const replaced = spans
    .filter((s) => s.text !== undefined && s.from >= from && s.to <= to && s.to > s.from)
    .sort((a, b) => a.from - b.from);
  const marks = spans.filter((s) => s.mark && s.to > s.from);

  let out = '';
  let plain = '';
  const flush = () => {
    out += unescaped(plain);
    plain = '';
  };
  // A mark has to hug the words it wraps, so it opens before the first non-space character and
  // closes after the last one.
  const open = new Map<number, string[]>();
  const close = new Map<number, string[]>();
  for (const mark of marks) {
    let start = Math.max(mark.from, from);
    let end = Math.min(mark.to, to);
    while (start < end && /\s/.test(chars[start] ?? '')) start++;
    while (end > start && /\s/.test(chars[end - 1] ?? '')) end--;
    if (start >= end || !mark.mark) continue;
    open.set(start, [...(open.get(start) ?? []), mark.mark]);
    close.set(end, [mark.mark, ...(close.get(end) ?? [])]);
  }

  let next = 0;
  for (let i = from; i <= to; i++) {
    const closing = close.get(i);
    const opening = open.get(i);
    if (closing || opening) {
      flush();
      out += (closing ?? []).join('') + (opening ?? []).join('');
    }
    if (i === to) break;
    while (replaced[next] && (replaced[next] as Span).from < i) next++;
    const span = replaced[next];
    if (span && span.from === i) {
      flush();
      out += span.text;
      // Marks that would close inside the replaced span close right after it.
      for (let j = i + 1; j < span.to; j++) out += (close.get(j) ?? []).join('');
      i = span.to - 1;
      continue;
    }
    plain += chars[i] ?? '';
  }
  flush();
  return out;
}

const range = (entity: Json, a = 'indices'): [number, number] | undefined => {
  const pair = entity[a];
  if (Array.isArray(pair) && typeof pair[0] === 'number' && typeof pair[1] === 'number') {
    return [pair[0], pair[1]];
  }
  return undefined;
};

/** Links, mentions, hashtags and cashtags as spans. `skip` drops a link (by its t.co form). */
function entitySpans(entities: Json | undefined, skip: (tco: string) => boolean): Span[] {
  const spans: Span[] = [];
  const add = (entity: Json, text: string) => {
    const at = range(entity);
    if (at) spans.push({ from: at[0], to: at[1], text });
  };
  for (const url of list(entities?.urls)) {
    const tco = str(url.url) ?? '';
    const target = str(url.expanded_url) ?? tco;
    add(url, skip(tco) || !target ? '' : link(str(url.display_url) ?? target, target));
  }
  // Attached media shows as a link in the text; the media itself is listed under the post.
  for (const media of list(entities?.media)) add(media, '');
  for (const mention of list(entities?.user_mentions)) {
    const handle = str(mention.screen_name);
    if (handle) add(mention, link(`@${handle}`, `https://x.com/${handle}`));
  }
  for (const tag of list(entities?.hashtags)) {
    const text = str(tag.text);
    if (text) add(tag, link(`#${text}`, `https://x.com/hashtag/${encodeURIComponent(text)}`));
  }
  for (const symbol of list(entities?.symbols)) {
    const text = str(symbol.text);
    if (text)
      add(symbol, link(`$${text}`, `https://x.com/search?q=%24${encodeURIComponent(text)}`));
  }
  return spans;
}

const MARKS: Record<string, string> = { bold: '**', italic: '*', strikethrough: '~~' };

/** The post's text as Markdown: the long form when there is one, else what X shows. */
function textOf(tweet: Json, legacy: Json, skip: (tco: string) => boolean): string {
  const note = obj(obj(obj(tweet.note_tweet)?.note_tweet_results)?.result);
  const long = str(note?.text);
  if (note && long !== undefined) {
    const spans = entitySpans(obj(note.entity_set), skip);
    for (const tag of list(obj(note.richtext)?.richtext_tags ?? note.richtext_tags)) {
      const from = num(tag.from_index);
      const to = num(tag.to_index);
      if (from === undefined || to === undefined || !Array.isArray(tag.richtext_types)) continue;
      for (const type of tag.richtext_types) {
        const mark = MARKS[String(type).toLowerCase()];
        if (mark) spans.push({ from, to, mark });
      }
    }
    return render([...long], spans).trim();
  }
  // What X shows leaves out the handles a reply starts with and the link to attached media.
  const chars = [...(str(legacy.full_text) ?? '')];
  const shown = range(legacy, 'display_text_range') ?? [0, chars.length];
  return render(chars, entitySpans(obj(legacy.entities), skip), shown[0], shown[1]).trim();
}

function mediaOf(legacy: Json): PostMedia[] {
  const media = list(obj(legacy.extended_entities)?.media ?? obj(legacy.entities)?.media);
  return media.flatMap((item): PostMedia[] => {
    const type = str(item.type);
    const still = str(item.media_url_https);
    if (type === 'photo') {
      const alt = str(item.ext_alt_text);
      return still
        ? [alt ? { type: 'photo', url: still, alt } : { type: 'photo', url: still }]
        : [];
    }
    // The sharpest file a browser plays on its own.
    const best = list(obj(item.video_info)?.variants)
      .filter((v) => str(v.content_type) === 'video/mp4' && str(v.url))
      .sort((a, b) => (num(b.bitrate) ?? 0) - (num(a.bitrate) ?? 0))[0];
    const url = str(best?.url) ?? still;
    return url ? [{ type: type === 'animated_gif' ? 'gif' : 'video', url }] : [];
  });
}

/** A card's named values: `title`, `domain`, its images. */
function cardValues(card: Json): Map<string, Json> {
  const values = new Map<string, Json>();
  for (const entry of list(card.binding_values)) {
    const key = str(entry.key);
    const value = obj(entry.value);
    if (key && value) values.set(key, value);
  }
  return values;
}

const CARD_IMAGES = [
  'photo_image_full_size_original',
  'summary_photo_image_original',
  'thumbnail_image_original',
  'player_image_original',
  'photo_image_full_size_large',
  'thumbnail_image_large',
];

/** The link card under a post, pointing where the author's link really goes. */
function cardOf(tweet: Json, links: Json[]): (PostCard & { tco: string }) | undefined {
  const card = obj(obj(tweet.card)?.legacy);
  const tco = str(card?.url);
  if (!card || !tco?.startsWith('https://t.co/')) return undefined;
  const values = cardValues(card);
  const title = str(values.get('title')?.string_value);
  if (!title) return undefined; // Polls, ads and app cards: nothing to link to.
  const result: PostCard & { tco: string } = {
    tco,
    url: str(links.find((l) => l.url === tco)?.expanded_url) ?? tco,
    title,
  };
  const domain = str(values.get('vanity_url')?.string_value ?? values.get('domain')?.string_value);
  if (domain) result.domain = domain;
  for (const key of CARD_IMAGES) {
    const image = str(obj(values.get(key)?.image_value)?.url);
    if (image) {
      result.image = image;
      break;
    }
  }
  return result;
}

/** A Community Note's text, with its source links. */
function noteOf(tweet: Json): string | undefined {
  const subtitle = obj(obj(tweet.birdwatch_pivot)?.subtitle);
  const text = str(subtitle?.text);
  if (!text) return undefined;
  const spans: Span[] = [];
  for (const entity of list(subtitle?.entities)) {
    const from = num(entity.fromIndex);
    const to = num(entity.toIndex);
    const url = str(obj(entity.ref)?.url);
    if (from === undefined || to === undefined || !url) continue;
    spans.push({ from, to, text: link([...text].slice(from, to).join(''), url) });
  }
  return render([...text], spans).trim() || undefined;
}

// ── Articles ──
// An article's body is a Draft.js document: blocks of text with style and entity ranges (in
// UTF-16 units), and a map of the entities the ranges point at.

interface Media {
  url: string;
  video: boolean;
}

function articleMedia(article: Json): Map<string, Media> {
  const media = new Map<string, Media>();
  for (const entity of list(article.media_entities)) {
    const id = str(entity.media_id);
    const info = obj(entity.media_info);
    if (!id || !info) continue;
    const image = str(info.original_img_url) ?? str(obj(info.preview_image)?.original_img_url);
    const video = list(info.variants)
      .filter((v) => str(v.content_type) === 'video/mp4' && str(v.url))
      .sort((a, b) => (num(b.bit_rate ?? b.bitrate) ?? 0) - (num(a.bit_rate ?? a.bitrate) ?? 0))[0];
    const url = str(video?.url) ?? image;
    if (url) media.set(id, { url, video: Boolean(video) });
  }
  return media;
}

function inline(block: Json, entities: Map<string, Json>): string {
  const text = str(block.text) ?? '';
  const spans: Span[] = [];
  for (const style of list(block.inlineStyleRanges)) {
    const from = num(style.offset);
    const length = num(style.length);
    const mark = MARKS[String(style.style).toLowerCase()];
    if (from !== undefined && length !== undefined && mark) {
      spans.push({ from, to: from + length, mark });
    }
  }
  // Spaces at either end of a linked phrase stay outside the link.
  const linked = (from: number, to: number, url: string) => {
    const [, lead = '', shown = '', trail = ''] =
      text.slice(from, to).match(/^(\s*)(.*?)(\s*)$/s) ?? [];
    if (shown) spans.push({ from, to, text: lead + link(shown, url) + trail });
  };
  for (const at of list(block.entityRanges)) {
    const from = num(at.offset);
    const length = num(at.length);
    const entity = entities.get(String(at.key));
    const url = str(obj(entity?.data)?.url);
    if (from !== undefined && length !== undefined && entity?.type === 'LINK' && url) {
      linked(from, from + length, url);
    }
  }
  // Addresses and handles typed straight into the text.
  const data = obj(block.data);
  const typed = (key: string, url: (shown: string) => string) => {
    for (const item of list(data?.[key])) {
      const from = num(item.fromIndex);
      const to = num(item.toIndex);
      if (from === undefined || to === undefined) continue;
      if (spans.some((s) => s.text !== undefined && s.from < to && s.to > from)) continue;
      linked(from, to, url(text.slice(from, to)));
    }
  };
  typed('urls', (shown) => (/^https?:\/\//i.test(shown) ? shown : `https://${shown}`));
  typed('mentions', (shown) => `https://x.com/${shown.replace(/^@/, '')}`);
  return render(text.split(''), spans);
}

/** A block that stands alone: pictures, a code sample, a divider, an embedded post. */
function atomic(block: Json, entities: Map<string, Json>, media: Map<string, Media>): string {
  const parts: string[] = [];
  for (const at of list(block.entityRanges)) {
    const entity = entities.get(String(at.key));
    const data = obj(entity?.data);
    const type = str(entity?.type);
    if (type === 'MARKDOWN') parts.push(str(data?.markdown) ?? '');
    else if (type === 'DIVIDER') parts.push('---');
    else if (type === 'TWEET' && str(data?.tweetId)) {
      parts.push(`[Post on X](https://x.com/i/status/${str(data?.tweetId)})`);
    } else if (type === 'MEDIA') {
      for (const item of list(data?.mediaItems)) {
        const found = media.get(str(item.mediaId) ?? '');
        if (found) parts.push(found.video ? `[Video](${found.url})` : `![Image](${found.url})`);
      }
      const caption = str(data?.caption);
      if (caption) parts.push(`*${caption}*`);
    } else if (type === 'LINK' && str(data?.url)) parts.push(`<${str(data?.url)}>`);
  }
  return parts.filter(Boolean).join('\n\n');
}

export function articleBody(article: Json): string | undefined {
  const state = obj(article.content_state);
  if (!state || !Array.isArray(state.blocks)) return undefined;
  const entities = new Map<string, Json>();
  // The map comes as a list of { key, value } pairs; Draft.js itself keys an object.
  if (Array.isArray(state.entityMap)) {
    for (const entry of list(state.entityMap)) {
      const value = obj(entry.value);
      if (value) entities.set(String(entry.key), value);
    }
  } else {
    for (const [key, value] of Object.entries(obj(state.entityMap) ?? {})) {
      const entity = obj(value);
      if (entity) entities.set(key, entity);
    }
  }
  const media = articleMedia(article);

  let out = '';
  let previous = '';
  let count = 0;
  for (const block of list(state.blocks)) {
    const type = str(block.type) ?? 'unstyled';
    count = type === 'ordered-list-item' ? count + 1 : 0;
    const text = type === 'atomic' ? atomic(block, entities, media) : inline(block, entities);
    if (!text.trim()) continue;
    let line: string;
    if (type === 'header-one') line = `## ${text}`;
    else if (type === 'header-two') line = `### ${text}`;
    else if (type === 'header-three') line = `#### ${text}`;
    else if (type === 'unordered-list-item') line = `- ${text}`;
    else if (type === 'ordered-list-item') line = `${count}. ${text}`;
    else if (type === 'blockquote') line = text.replace(/^/gm, '> ');
    else if (type === 'code-block') line = `\`\`\`\n${str(block.text) ?? ''}\n\`\`\``;
    else line = text;
    // List items sit on consecutive lines; everything else gets a blank line between.
    const inList = type.endsWith('list-item') && type === previous;
    out += out ? (inList ? '\n' : '\n\n') + line : line;
    previous = type;
  }
  return out || undefined;
}

function articleOf(tweet: Json): PostArticle | undefined {
  const article = obj(obj(obj(tweet.article)?.article_results)?.result);
  const title = str(article?.title);
  if (!article || !title) return undefined;
  const result: PostArticle = { title };
  const cover = str(obj(obj(article.cover_media)?.media_info)?.original_img_url);
  if (cover) result.cover = cover;
  const body = articleBody(article);
  if (body) result.body = body;
  const preview = str(article.preview_text);
  if (preview) result.preview = preview;
  const published = num(obj(article.metadata)?.first_published_at_secs);
  if (published) result.publishedAt = published * 1000;
  return result;
}

// ── Posts ──

export function postFrom(tweet: Json, nested = false): Post | undefined {
  const id = str(tweet.rest_id);
  const legacy = obj(tweet.legacy);
  const user = obj(obj(obj(tweet.core)?.user_results)?.result);
  if (!id || !legacy || !user) return undefined;

  const userLegacy = obj(user.legacy);
  const core = obj(user.core);
  const verified =
    user.is_blue_verified === true ||
    Boolean(str(obj(user.verification)?.verified_type) ?? str(userLegacy?.verified_type));

  const note = obj(obj(obj(tweet.note_tweet)?.note_tweet_results)?.result);
  const links = [...list(obj(legacy.entities)?.urls), ...list(obj(note?.entity_set)?.urls)];
  const article = articleOf(tweet);
  const card = article ? undefined : cardOf(tweet, links);
  const quoteLink = str(obj(legacy.quoted_status_permalink)?.url);
  // An article's post is only the link to it. The link to a quoted post shows as the quote,
  // and a card's link is the card's own line when the text ends with it.
  const lastLink = links.map((l) => str(l.url)).findLast((tco) => tco && tco !== quoteLink);
  const skip = (tco: string) =>
    Boolean(article) || tco === quoteLink || (tco === card?.tco && tco === lastLink);

  const time = Date.parse(str(legacy.created_at) ?? '');
  const views = Number(str(obj(tweet.views)?.count));
  const post: Post = {
    id,
    authorId: str(user.rest_id) ?? '',
    author: {
      handle: str(core?.screen_name) ?? str(userLegacy?.screen_name) ?? '',
      name: str(core?.name) ?? str(userLegacy?.name) ?? '',
      verified,
    },
    text: textOf(tweet, legacy, skip),
    media: mediaOf(legacy),
    counts: {},
  };
  if (!Number.isNaN(time)) post.createdAt = time;
  for (const [key, value] of [
    ['replies', num(legacy.reply_count)],
    ['reposts', num(legacy.retweet_count)],
    ['likes', num(legacy.favorite_count)],
    ['bookmarks', num(legacy.bookmark_count)],
    ['views', Number.isNaN(views) ? undefined : views],
  ] as const) {
    if (value !== undefined) post.counts[key] = value;
  }
  if (card) {
    const { tco: _, ...rest } = card;
    post.card = rest;
  }
  if (article) post.article = article;
  const community = noteOf(tweet);
  if (community) post.note = community;
  const replyToId = str(legacy.in_reply_to_status_id_str);
  if (replyToId) post.replyToId = replyToId;
  const replyToUserId = str(legacy.in_reply_to_user_id_str);
  if (replyToUserId) post.replyToUserId = replyToUserId;
  // A quote inside a quote is only a link on X too.
  const quote = nested ? undefined : unwrap(obj(tweet.quoted_status_result)?.result);
  const quoted = quote && postFrom(quote, true);
  if (quoted) post.quote = quoted;
  return post;
}

export interface ReplyModule {
  /** The module's entry id (`conversationthread-<id>`). */
  id: string;
  /** Post ids in the module, in X's order, with ads dropped; empty removes a stored module. */
  postIds: string[];
}

export interface Extracted {
  posts: Post[];
  /** Ids of posts that X followed with a "Show more" inside a thread: more exists past them. */
  cutAfter: string[];
  /** Reply modules from TweetDetail, in the order the response gave them. */
  modules?: ReplyModule[];
  /** Posts added to an existing module via TimelineAddToModule. */
  moduleAdditions?: ReplyModule[];
  /** Post ids carried as `tweet-<id>` entries in the response's instructions. */
  fresh?: string[];
  /** Post ids marked as ads inside reply modules (both markings). */
  ads?: string[];
}

const DIGITS = /^\d+$/;

function rawTweetId(item: Json): string | undefined {
  const content = obj(obj(item.item)?.itemContent);
  return str(unwrap(obj(content?.tweet_results)?.result)?.rest_id);
}

/** Accepts a module item only when its unwrapped result is a Tweet with a digits-only rest_id. */
function validTweetId(item: Json): string | undefined {
  const content = obj(obj(item.item)?.itemContent);
  const tweet = unwrap(obj(content?.tweet_results)?.result);
  if (tweet?.__typename !== 'Tweet') return undefined;
  const id = str(tweet.rest_id);
  return id && DIGITS.test(id) ? id : undefined;
}

function isAdItem(item: Json): boolean {
  const entryId = str(item.entryId ?? item.entry_id);
  const content = obj(obj(item.item)?.itemContent);
  return Boolean(
    entryId?.includes('promoted-tweet') ||
      obj(content?.promotedMetadata) ||
      obj(item.promotedMetadata),
  );
}

/**
 * Reads reply module items in response order, dropping ads (while recording their ids) and
 * rejecting non-Tweet or non-numeric items. When `requireTop` is true, an invalid or promoted
 * top-level item drops the whole module so an answer never becomes a top-level reply.
 */
function readModuleItems(
  rawItems: unknown,
  requireTop: boolean,
  modulePromoted = false,
): { postIds: string[]; ads: string[] } {
  const postIds: string[] = [];
  const ads: string[] = [];
  let sawTop = false;
  let dropModule = modulePromoted;

  for (const item of list(rawItems)) {
    const content = obj(obj(item.item)?.itemContent);
    if (content?.cursorType && !content.tweet_results) continue;
    if (modulePromoted || isAdItem(item)) {
      const adId = rawTweetId(item);
      if (adId) ads.push(adId);
      if (requireTop && !sawTop) {
        sawTop = true;
        dropModule = true;
      }
      continue;
    }
    const id = validTweetId(item);
    if (requireTop && !sawTop) {
      sawTop = true;
      if (!id) {
        dropModule = true;
        continue;
      }
    }
    if (!dropModule && id && !postIds.includes(id)) postIds.push(id);
  }
  return { postIds: dropModule ? [] : postIds, ads };
}

/** Reads timeline instructions in response order for reply modules, additions, ads and focal entries. */
function readInstructions(
  rawInstructions: unknown[],
  modules: ReplyModule[],
  moduleAdditions: ReplyModule[],
  fresh: string[],
  ads: string[],
) {
  for (const instruction of list(rawInstructions)) {
    if (Array.isArray(instruction.entries)) {
      for (const entry of list(instruction.entries)) {
        const entryId = str(entry.entryId);
        if (!entryId) continue;
        const tweetMatch = entryId.match(/^tweet-(\d+)$/);
        if (tweetMatch?.[1] && !obj(obj(obj(entry.content)?.itemContent)?.promotedMetadata)) {
          fresh.push(tweetMatch[1]);
          continue;
        }
        if (entryId.startsWith('conversationthread-')) {
          const promoted = entryId.includes('promoted-tweet');
          const rawItems = obj(entry.content)?.items;
          if (Array.isArray(rawItems)) {
            const read = readModuleItems(rawItems, true, promoted);
            ads.push(...read.ads);
            modules.push({ id: entryId, postIds: read.postIds });
          } else if (promoted) {
            modules.push({ id: entryId, postIds: [] });
          }
        }
      }
    }
    if (instruction.type === 'TimelineAddToModule') {
      const moduleId = str(instruction.moduleEntryId);
      if (moduleId?.startsWith('conversationthread-') && Array.isArray(instruction.moduleItems)) {
        const promoted = moduleId.includes('promoted-tweet');
        const read = readModuleItems(instruction.moduleItems, false, promoted);
        ads.push(...read.ads);
        if (read.postIds.length) moduleAdditions.push({ id: moduleId, postIds: read.postIds });
      }
    }
  }
}

/** Every post anywhere in a response, where X cut a thread short, and TweetDetail reply modules. */
export function extractPosts(response: unknown): Extracted {
  const posts = new Map<string, Post>();
  const cutAfter: string[] = [];
  const modules: ReplyModule[] = [];
  const moduleAdditions: ReplyModule[] = [];
  const fresh: string[] = [];
  const ads: string[] = [];
  const stack: unknown[] = [response];
  while (stack.length) {
    const value = stack.pop();
    if (Array.isArray(value)) {
      stack.push(...value);
      continue;
    }
    const o = obj(value);
    if (!o) continue;
    if (o.__typename === 'Tweet') {
      const post = postFrom(o);
      if (post && !posts.has(post.id)) posts.set(post.id, post);
    }
    // A thread arrives as a module of items; a cursor among them stands for the posts left out.
    if (Array.isArray(o.items) && str(o.entryId)?.startsWith('conversationthread-')) {
      let last: string | undefined;
      for (const item of list(o.items)) {
        const content = obj(obj(item.item)?.itemContent);
        const id = str(unwrap(obj(content?.tweet_results)?.result)?.rest_id);
        if (id) last = id;
        else if (content?.cursorType && last) cutAfter.push(last);
      }
    }
    if (Array.isArray(o.instructions)) {
      readInstructions(o.instructions, modules, moduleAdditions, fresh, ads);
    }
    for (const child of Object.values(o)) if (child && typeof child === 'object') stack.push(child);
  }
  return { posts: [...posts.values()], cutAfter, modules, moduleAdditions, fresh, ads };
}

// ── What has been loaded ──

const LIMIT = 4000;

/** Compares post ids, which are numbers too long for a number. */
const older = (a: string, b: string) => a.length - b.length || (a < b ? -1 : a > b ? 1 : 0);

export interface MarkdownAnswer {
  kind: MarkdownKind;
  /** Posts in the thread. */
  count: number;
  /** Loaded reply modules under the focal post as post id lists (when `build` is false). */
  replies?: string[][];
  /** Top-level replies included in `markdown` (when built with replies). */
  replyCount?: number;
  /** Ends with a line break and nothing after it, so it pastes as whole lines. */
  markdown?: string;
  fileName?: string;
  /** What is missing, in words for the reader, when X had not loaded everything. */
  partial?: string;
}

export interface AnswerOptions {
  /** Include the loaded replies under the focal post. */
  replies?: boolean;
  /** Ids of replies (and answers to them) to leave out as filtered. */
  skip?: readonly string[];
}

export class PostStore {
  private posts = new Map<string, Post>();
  private cutAfter = new Set<string>();
  /** Focal post id → reply modules in X's order. */
  private replies = new Map<string, ReplyModule[]>();
  /** Post ids seen marked as ads in reply modules, bounded with `posts`. */
  private ads = new Set<string>();
  private limit: number;

  constructor(limit = LIMIT) {
    this.limit = limit;
  }

  private removeModule(modId: string) {
    for (const [focal, existing] of this.replies) {
      const at = existing.findIndex((entry) => entry.id === modId);
      if (at < 0) continue;
      existing.splice(at, 1);
      if (!existing.length) this.replies.delete(focal);
    }
  }

  add({ posts, cutAfter, modules = [], moduleAdditions = [], fresh = [], ads = [] }: Extracted) {
    for (const post of posts) {
      const known = this.posts.get(post.id);
      // An article's body only comes with its own page; a later, thinner copy doesn't lose it.
      if (known?.article?.body && post.article && !post.article.body) {
        post.article.body = known.article.body;
      }
      this.posts.delete(post.id);
      this.posts.set(post.id, post);
    }
    for (const id of cutAfter) this.cutAfter.add(id);

    if (ads.length) {
      for (const id of ads) {
        this.ads.delete(id);
        this.ads.add(id);
      }
      // Drop any previously stored module whose top-level reply is now known to be an ad,
      // and strip ad answers from existing modules.
      for (const [focal, existing] of this.replies) {
        const kept: ReplyModule[] = [];
        for (const mod of existing) {
          const top = mod.postIds[0];
          if (!top || this.ads.has(top)) continue;
          kept.push({
            id: mod.id,
            postIds: [top, ...mod.postIds.slice(1).filter((id) => !this.ads.has(id))],
          });
        }
        if (kept.length) this.replies.set(focal, kept);
        else this.replies.delete(focal);
      }
    }

    // Replace what is recorded for F only when the same response carries at least one reply
    // module attaching to F, so opening a reply (whose page also carries tweet-<F>) keeps F's replies.
    const freshSet = new Set(fresh);
    const cleared = new Set<string>();

    for (const mod of modules) {
      const firstId = mod.postIds[0];
      const firstPost = firstId && !this.ads.has(firstId) ? this.posts.get(firstId) : undefined;
      const focal = firstPost?.replyToId;
      if (!firstId || !firstPost || !focal) {
        this.removeModule(mod.id);
        continue;
      }
      const postIds = [
        firstId,
        ...mod.postIds.slice(1).filter((id) => this.posts.has(id) && !this.ads.has(id)),
      ];
      if (freshSet.has(focal) && !cleared.has(focal)) {
        this.replies.delete(focal);
        cleared.add(focal);
      }
      const existing = this.replies.get(focal) ?? [];
      const at = existing.findIndex((entry) => entry.id === mod.id);
      if (at >= 0) existing[at] = { id: mod.id, postIds };
      else existing.push({ id: mod.id, postIds });
      this.replies.delete(focal);
      this.replies.set(focal, existing);
    }

    for (const addition of moduleAdditions) {
      const postIds = addition.postIds.filter((id) => this.posts.has(id) && !this.ads.has(id));
      if (!postIds.length) continue;
      for (const [focal, existing] of this.replies) {
        const target = existing.find((entry) => entry.id === addition.id);
        if (!target) continue;
        for (const id of postIds) {
          if (!target.postIds.includes(id)) target.postIds.push(id);
        }
        this.replies.delete(focal);
        this.replies.set(focal, existing);
        break;
      }
    }

    const evicted = new Set<string>();
    for (const id of this.posts.keys()) {
      if (this.posts.size <= this.limit) break;
      this.posts.delete(id);
      this.cutAfter.delete(id);
      this.ads.delete(id);
      evicted.add(id);
    }
    if (evicted.size) {
      for (const [focal, existing] of this.replies) {
        if (evicted.has(focal)) {
          this.replies.delete(focal);
          continue;
        }
        const kept: ReplyModule[] = [];
        for (const mod of existing) {
          const top = mod.postIds[0];
          if (!top || evicted.has(top) || !this.posts.has(top) || this.ads.has(top)) continue;
          const postIds = [
            top,
            ...mod.postIds
              .slice(1)
              .filter((id) => !evicted.has(id) && this.posts.has(id) && !this.ads.has(id)),
          ];
          kept.push({ id: mod.id, postIds });
        }
        if (kept.length) this.replies.set(focal, kept);
        else this.replies.delete(focal);
      }
    }
    for (const focal of this.replies.keys()) {
      if (this.replies.size <= this.limit) break;
      this.replies.delete(focal);
    }
    for (const id of this.ads) {
      if (this.ads.size <= this.limit) break;
      this.ads.delete(id);
    }
  }

  get(id: string): Post | undefined {
    return this.posts.get(id);
  }

  /** Loaded reply modules for `id` in X's order, dropping ads and modules whose top reply is in the author's thread. */
  replyModules(id: string): string[][] {
    const existing = this.replies.get(id);
    if (!existing?.length) return [];
    const threadIds = new Set(this.thread(id).map((post) => post.id));
    const result: string[][] = [];
    for (const mod of existing) {
      const top = mod.postIds[0];
      if (!top || threadIds.has(top) || this.ads.has(top) || !this.posts.has(top)) continue;
      const postIds = [
        top,
        ...mod.postIds
          .slice(1)
          .filter((pid) => !threadIds.has(pid) && !this.ads.has(pid) && this.posts.has(pid)),
      ];
      result.push(postIds);
    }
    return result;
  }

  /** The author's own run of posts through `id`: each one a reply to the one before. Ads are never included. */
  thread(id: string): Post[] {
    const start = this.posts.get(id);
    if (!start) return [];
    const chain = [start];
    for (let first = start; first.replyToId; ) {
      if (this.ads.has(first.replyToId)) break;
      const parent = this.posts.get(first.replyToId);
      if (!parent || parent.authorId !== first.authorId || chain.includes(parent)) break;
      chain.unshift(parent);
      first = parent;
    }
    const next = new Map<string, Post>();
    for (const post of this.posts.values()) {
      if (this.ads.has(post.id)) continue;
      if (!post.replyToId || this.posts.get(post.replyToId)?.authorId !== post.authorId) continue;
      const rival = next.get(post.replyToId);
      if (!rival || older(post.id, rival.id) < 0) next.set(post.replyToId, post);
    }
    for (let last = start; ; ) {
      const child = next.get(last.id);
      if (!child || chain.includes(child)) break;
      chain.push(child);
      last = child;
    }
    return chain;
  }

  /**
   * What "Copy as Markdown" gives for a post: the article when it is one, the whole thread from
   * the post a page is about (`focal`), otherwise the post alone. With `opts.replies` on the
   * focal post, appends the loaded replies after skipping `opts.skip`.
   */
  answer(
    id: string,
    focal: string | undefined,
    build: boolean,
    opts?: AnswerOptions,
  ): MarkdownAnswer | undefined {
    const post = this.posts.get(id);
    if (!post) return undefined;

    let kind: MarkdownKind;
    let count: number;
    let partial: string | undefined;
    let filePost = post;
    let formatBase: () => string;

    if (post.article) {
      kind = 'article';
      count = 1;
      if (!post.article.body) {
        partial = 'Only the opening lines: open the article to copy all of it.';
      }
      formatBase = () => formatArticle(post);
    } else {
      const chain = id === focal ? this.thread(id) : [post];
      const first = chain[0] ?? post;
      if (chain.length < 2) {
        kind = 'post';
        count = 1;
        formatBase = () => formatPost(post);
      } else {
        kind = 'thread';
        count = chain.length;
        filePost = first;
        const before =
          first.replyToId &&
          first.replyToUserId === first.authorId &&
          !this.posts.has(first.replyToId);
        const after = this.cutAfter.has((chain.at(-1) ?? post).id);
        if (before || after) {
          partial = `X had only loaded ${chain.length} posts of this thread: ${
            before ? 'the earlier ones are missing' : 'scroll to load the rest'
          }.`;
        }
        formatBase = () => formatThread(chain, partial);
      }
    }

    const answer: MarkdownAnswer = { kind, count };
    if (partial) answer.partial = partial;

    const modules = id === focal ? this.replyModules(id) : [];
    if (!build) {
      if (modules.length) answer.replies = modules;
      return answer;
    }

    if (!opts?.replies) {
      answer.markdown = `${formatBase()}\n`;
      answer.fileName = fileName(kind, filePost);
      return answer;
    }

    const skip = new Set(opts.skip ?? []);
    const threads: ReplyThread[] = [];
    let filtered = 0;
    for (const ids of modules) {
      const [topId, ...answerIds] = ids;
      if (!topId) continue;
      if (skip.has(topId)) {
        filtered++;
        continue;
      }
      const top = this.posts.get(topId);
      if (!top || this.ads.has(topId)) continue;
      const answers = answerIds
        .filter((pid) => !skip.has(pid) && !this.ads.has(pid))
        .map((pid) => this.posts.get(pid))
        .filter((p): p is Post => p !== undefined)
        .map((p) => {
          const replyTo = p.replyToId
            ? this.posts.get(p.replyToId)?.author.handle || undefined
            : undefined;
          return replyTo ? { post: p, replyTo } : { post: p };
        });
      threads.push({ reply: top, answers });
    }

    if (threads.length) {
      const section = formatReplies(threads, { total: post.counts.replies, filtered });
      answer.markdown = `${formatBase()}\n\n---\n\n${section}\n`;
      answer.fileName = fileName(kind, filePost, true);
      answer.replyCount = threads.length;
    } else {
      answer.markdown = `${formatBase()}\n`;
      answer.fileName = fileName(kind, filePost);
      answer.replyCount = 0;
    }
    return answer;
  }
}
