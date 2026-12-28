import type { Feature } from '../core/feature.ts';
import archive from './archive/index.ts';
import articleDate from './article-date/index.ts';
import bots from './bots/index.ts';
import catchUp from './catch-up/index.ts';
import cleanLinks from './clean-links/index.ts';
import composer from './composer/index.ts';
import expand from './expand/index.ts';
import following from './following/index.ts';
import grok from './grok/index.ts';
import hoverCard from './hover-card/index.ts';
import layout from './layout/index.ts';
import markdown from './markdown/index.ts';
import menu from './menu/index.ts';
import metrics from './metrics/index.ts';
import people from './people/index.ts';
import postMenus from './post-menus/index.ts';
import postPage from './post-page/index.ts';
import replyTriage from './reply-triage/index.ts';
import reposts from './reposts/index.ts';
import strayReplies from './stray-replies/index.ts';
import suggestions from './suggestions/index.ts';
import timestamps from './timestamps/index.ts';
import videoSpeed from './video-speed/index.ts';
import why from './why/index.ts';
import words from './words/index.ts';

// The order features start in. Where each one sits in the settings is in ui/settings/pages.ts.
export const features: readonly Feature[] = [
  grok,
  suggestions,
  menu,
  metrics,
  postPage,
  composer,
  following,
  catchUp,
  expand,
  // Before the other filters: a flagged account is the stronger reason to collapse a post.
  bots,
  // Right after Bots, so the reader's own words win over Reply triage's reasons.
  words,
  // After bots and words: the reader's own per-person rules win over automatic filters.
  people,
  replyTriage,
  strayReplies,
  reposts,
  why,
  layout,
  timestamps,
  articleDate,
  hoverCard,
  videoSpeed,
  cleanLinks,
  markdown,
  // After Markdown, whose rows it also arranges.
  postMenus,
  archive,
];
