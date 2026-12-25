// Posts, threads and articles as Markdown. The layout comes from the Page Content to Markdown
// extension, by the same author (its X formatter), fed here from X's responses instead of the page.

export interface PostAuthor {
  handle: string;
  name: string;
  verified: boolean;
}

export interface PostMedia {
  type: 'photo' | 'video' | 'gif';
  url: string;
  /** The description the author gave a photo. */
  alt?: string;
}

export interface PostCard {
  url: string;
  title?: string;
  domain?: string;
  image?: string;
}

export interface PostCounts {
  replies?: number;
  reposts?: number;
  likes?: number;
  bookmarks?: number;
  views?: number;
}

export interface PostArticle {
  title: string;
  cover?: string;
  /** The article as Markdown. X only sends it on the article's own page. */
  body?: string;
  /** The opening lines, which X sends everywhere the article's card shows. */
  preview?: string;
  publishedAt?: number;
}

/** One post, with its text already written as Markdown (links, mentions, bold). */
export interface Post {
  id: string;
  author: PostAuthor;
  authorId: string;
  createdAt?: number;
  text: string;
  media: PostMedia[];
  card?: PostCard;
  quote?: Post;
  /** The Community Note under the post. */
  note?: string;
  counts: PostCounts;
  replyToId?: string;
  replyToUserId?: string;
  article?: PostArticle;
}

export type MarkdownKind = 'post' | 'thread' | 'article';

/** One reply thread under a post: the top-level reply, then the answers X shows under it. */
export interface ReplyThread {
  reply: Post;
  answers: {
    post: Post;
    /** Handle of the post this answer replies to, when known. */
    replyTo?: string;
  }[];
}

export interface RepliesOptions {
  /** The focal post's total reply count, when known. */
  total?: number;
  /** Top-level replies left out as filtered by Eleven. */
  filtered?: number;
}

const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

/** The reader's local time, as X shows it on the post. */
export function formatDate(ms: number): string {
  const date = new Date(ms);
  const hours = date.getHours();
  const minutes = String(date.getMinutes()).padStart(2, '0');
  return `${MONTHS[date.getMonth()]} ${date.getDate()}, ${date.getFullYear()} at ${hours % 12 || 12}:${minutes} ${hours >= 12 ? 'PM' : 'AM'}`;
}

export function formatNumber(n: number): string {
  const short = (value: number, suffix: string) =>
    `${value % 1 === 0 ? value : value.toFixed(1)}${suffix}`;
  if (n >= 1_000_000) return short(n / 1_000_000, 'M');
  if (n >= 1_000) return short(n / 1_000, 'K');
  return String(n);
}

const postUrl = (post: Post) => `https://x.com/${post.author.handle}/status/${post.id}`;

function authorHeading({ handle, name, verified }: PostAuthor, prefix = '##'): string {
  const shown = name && verified ? `${name} ✓` : name;
  if (handle && shown) return `${prefix} @${handle} (${shown})`;
  return handle || shown ? `${prefix} ${handle ? `@${handle}` : shown}` : '';
}

/** Replies, reposts, likes, bookmarks, views: the order X shows them in. Zeroes are left out. */
function engagement(counts: PostCounts): string {
  const row: [string, number | undefined][] = [
    ['💬', counts.replies],
    ['🔁', counts.reposts],
    ['❤️', counts.likes],
    ['🔖', counts.bookmarks],
    ['👁', counts.views],
  ];
  return row.flatMap(([icon, n]) => (n && n > 0 ? [`${icon} ${formatNumber(n)}`] : [])).join('  ');
}

/** A label inside `[…]`: on one line, with nothing that would end it early. */
const label = (text: string) => text.replace(/\s+/g, ' ').replace(/[[\]]/g, '\\$&').trim();

function mediaLine(item: PostMedia): string {
  if (item.type === 'video') return `[Video](${item.url})`;
  if (item.type === 'gif') return `[GIF](${item.url})`;
  return `![${label(item.alt ?? '') || 'Image'}](${item.url})`;
}

function cardLines(card: PostCard): string {
  const title = label(card.title ?? '');
  const head = `🔗 [**${title || 'Linked card'}**](${card.url})`;
  const lines = [card.domain ? `${head} — ${card.domain}` : head];
  if (card.image) lines.push('', `![${title || 'Card image'}](${card.image})`);
  return lines.join('\n');
}

/** Every line gets its `>`, blank ones too, or the later paragraphs fall out of the quote. */
const blockquote = (text: string) =>
  text
    .split('\n')
    .map((line) => (line ? `> ${line}` : '>'))
    .join('\n');

/** Text, media and link card: what a post and a post quoted inside it have in common. */
function body(post: Post): string[] {
  const parts: string[] = [];
  if (post.text) parts.push(post.text);
  for (const item of post.media) parts.push(mediaLine(item));
  if (post.card) parts.push(cardLines(post.card));
  if (post.article) parts.push(articleCard(post));
  return parts;
}

/** An article inside a post that isn't being copied as the article: its title, linked. */
function articleCard(post: Post): string {
  const { title, preview } = post.article ?? { title: '' };
  const head = `📄 [**${label(title) || 'Article'}**](${postUrl(post)})`;
  return preview ? `${head}\n\n${preview}` : head;
}

function quoted(post: Post): string {
  const { handle, name } = post.author;
  const lines: string[] = [];
  if (handle && name) lines.push(`**@${handle}** (${name})`);
  else if (handle || name) lines.push(`**${handle ? `@${handle}` : name}**`);
  if (post.createdAt) lines.push(`*[${formatDate(post.createdAt)}](${postUrl(post)})*`);
  return blockquote([lines.join('\n'), ...body(post)].join('\n\n'));
}

/** Body, quoted post, Community Note and counts: everything under a post's header. */
function postParts(post: Post): string[] {
  const parts = [...body(post)];
  if (post.quote) parts.push(quoted(post.quote));
  if (post.note) parts.push(blockquote(`👥 **Community Note**\n\n${post.note}`));
  const stats = engagement(post.counts);
  if (stats) parts.push(stats);
  return parts;
}

export function formatPost(post: Post): string {
  const head = [authorHeading(post.author)];
  if (post.createdAt) head.push(`*Posted: [${formatDate(post.createdAt)}](${postUrl(post)})*`);
  return [head.filter(Boolean).join('\n'), ...postParts(post)].filter(Boolean).join('\n\n');
}

function formatReply(post: Post): string {
  const head = [authorHeading(post.author, '###')];
  if (post.createdAt) head.push(`*[${formatDate(post.createdAt)}](${postUrl(post)})*`);
  return [head.filter(Boolean).join('\n'), ...postParts(post)].filter(Boolean).join('\n\n');
}

function formatAnswer(post: Post, replyTo?: string): string {
  const { handle, name, verified } = post.author;
  const shown = name && verified ? `${name} ✓` : name;
  const who =
    handle && shown
      ? `**@${handle}** (${shown})`
      : handle || shown
        ? `**${handle ? `@${handle}` : shown}**`
        : '';
  const first = [who, replyTo ? `replying to @${replyTo}` : ''].filter(Boolean).join(' ');
  const head: string[] = [];
  if (first) head.push(`↳ ${first}`);
  if (post.createdAt) head.push(`*[${formatDate(post.createdAt)}](${postUrl(post)})*`);
  return blockquote([head.join('\n'), ...postParts(post)].filter(Boolean).join('\n\n'));
}

const plainNumber = (n: number) => n.toLocaleString('en-US');

/**
 * The replies section appended under a post, thread or article: heading, count note, and each
 * reply thread separated by a horizontal rule.
 */
export function formatReplies(
  threads: readonly ReplyThread[],
  options: RepliesOptions = {},
): string {
  const included = threads.length;
  const { total, filtered = 0 } = options;
  const count =
    total !== undefined && total > included
      ? `${plainNumber(included)} of ${plainNumber(total)} replies`
      : `${plainNumber(included)} ${included === 1 ? 'reply' : 'replies'}`;
  const leftOut = filtered > 0 ? ` ${plainNumber(filtered)} filtered by Eleven left out.` : '';
  const note = `*${count}, in X's order.${leftOut}*`;
  const blocks = threads.map(({ reply, answers }) =>
    [formatReply(reply), ...answers.map(({ post, replyTo }) => formatAnswer(post, replyTo))].join(
      '\n\n',
    ),
  );
  return ['## Replies', note, blocks.join('\n\n---\n\n')].filter(Boolean).join('\n\n');
}

/** Posts with a rule between them. `partial` says what X had not loaded when it was copied. */
export function formatThread(posts: Post[], partial?: string): string {
  const parts = posts.map(formatPost);
  if (partial) parts.push(`*${partial}*`);
  return parts.join('\n\n---\n\n');
}

export function formatArticle(post: Post): string {
  const article = post.article;
  if (!article) return formatPost(post);

  const published = article.publishedAt ?? post.createdAt;
  const head = [authorHeading(post.author)];
  if (published) head.push(`*Published: [${formatDate(published)}](${postUrl(post)})*`);

  const parts = [`# ${article.title.trim()}`, head.filter(Boolean).join('\n'), '---'];
  if (article.cover) parts.push(`![Cover](${article.cover})`);
  parts.push(article.body ?? article.preview ?? '');
  if (!article.body)
    parts.push(`*Only the opening lines: open the article on X to copy all of it.*`);
  const stats = engagement(post.counts);
  if (stats) parts.push('---', stats);
  return parts.filter(Boolean).join('\n\n');
}

/** A file name any system accepts: no path or reserved characters, and not too long. */
function safeName(name: string): string {
  const clean = name
    // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters can't be in a file name
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^\.+/, '');
  return [...clean].slice(0, 80).join('').trim();
}

export function fileName(kind: MarkdownKind, post: Post, withReplies = false): string {
  const day = post.createdAt ? new Date(post.createdAt) : undefined;
  const date = day
    ? ` ${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, '0')}-${String(day.getDate()).padStart(2, '0')}`
    : '';
  const title =
    kind === 'article' ? post.article?.title : `X ${kind} by @${post.author.handle}${date}`;
  return `${safeName(title ?? '') || 'X post'}${withReplies ? ' with replies' : ''}.md`;
}
