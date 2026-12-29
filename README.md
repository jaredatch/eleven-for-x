<p align="center">
  <img src="assets/icon.svg" width="96" height="96" alt="Eleven's icon: a white pixel 11 on a black square">
</p>

<h1 align="center">Eleven for X</h1>

<p align="center">
  X is ten in Roman numerals. This goes to eleven.
</p>

<p align="center">
  <a href="https://addons.mozilla.org/en-US/firefox/addon/eleven-for-x/"><img src="https://img.shields.io/badge/Get_it_for-Firefox-FF7139?style=for-the-badge&logo=firefoxbrowser&logoColor=white" alt="Get Eleven for Firefox"></a>
  <a href="https://chromewebstore.google.com/detail/eleven-for-x/dgndddgdinikieokoidmgpdbcipolmka"><img src="https://img.shields.io/badge/Get_it_for-Chrome-4285F4?style=for-the-badge&logo=googlechrome&logoColor=white" alt="Get Eleven for Chrome"></a>
</p>

<p align="center">
  <a href="https://github.com/jaredatch/eleven-for-x/releases/latest"><img src="https://img.shields.io/github/v/release/jaredatch/eleven-for-x?label=version" alt="Latest version"></a>
  <a href="https://github.com/jaredatch/eleven-for-x/actions/workflows/ci.yml"><img src="https://github.com/jaredatch/eleven-for-x/actions/workflows/ci.yml/badge.svg" alt="CI status"></a>
  <a href="LICENSE"><img src="https://img.shields.io/github/license/jaredatch/eleven-for-x" alt="MIT license"></a>
</p>

<p align="center">
  <a href="https://ja.red/eleven-for-x/">Website</a> ·
  <a href="#what-it-does">What it does</a> ·
  <a href="#how-eleven-stays-on-xs-good-side">Is it safe for my account?</a> ·
  <a href="#privacy-and-permissions">Privacy</a> ·
  <a href="#faq">FAQ</a>
</p>

Eleven is a free browser extension for Firefox and Chrome that makes X.com a bit more enjoyable. Don't get me wrong, X is good, but this takes it to 11.

It's a pile of fixes and tweaks for X.com, with sane defaults so it's useful out of the box. Every one of them is a setting though, so you can set X up the way you like it.

Think of it like Reddit Enhancement Suite (RES), but for X. That's the goal.

Eleven has quite a few tricks up its sleeve at this point. Some of my favorites:

- **[Reply filters](#filter-the-replies).** On a post's page, replies that look like bots fold down to one line that says why ("replied in 2s"), and people you follow get a highlight.
- **[Bots and AI slop](#bots-and-ai-slop).** Posts from accounts flagged for spam or AI-written replies collapse to a line, wherever they show up.
- **[Reposts, per person](#reposts-per-person).** Like someone's posts but not the forty things they repost a day? Fold just their reposts to a line, and still open the good ones.
- **[Why this post?](#why-this-post)** A small mark on posts X suggested in For you. Point at it and it tells you why the post is there.
- **[Copy as Markdown](#copy-as-markdown).** A post, a whole thread or a full article, with its loaded replies if you want them, straight from the Share menu to your clipboard or a file.
- **[View Archived](#archived-links).** A link under news cards that opens an archived copy of the page.
- **[Hide Grok](#hide-grok-and-whatever-else-you-never-use).** And Premium, and Who to follow, and anything else you never click.
- **[Your own post menus](#customize-post-menus).** A post's ⋯ menu is a long one. Hide the rows you never use and drag the rest into your order.

That's about a third of it. [The rest is below](#what-it-does).

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/screenshots/settings-dark.png">
    <img src="assets/screenshots/settings-light.png" width="820" alt="Eleven's settings open over X: X's own menu on the left with an Eleven item in it, then Eleven's list of pages, then the Filters page with its switches">
  </picture>
</p>

<p align="center">
  Those are Eleven's settings, not X's. I measured X's own type and spacing so they'd feel like part of the site.
</p>

Importantly, Eleven does NOT make requests of its own to X. It never likes, follows, blocks or posts for you. It just reads what X already loaded into the page and, for two settings, changes a parameter on a request X was already sending. You can read [the details](#how-eleven-stays-on-xs-good-side) if you like, including the few places where it does a little more than read.

One catch: X is moving accounts to a new web client, and only [part of Eleven](#xs-new-client) works there so far.

Eleven is unofficial. Not affiliated with, endorsed by, or sponsored by X Corp. Yada, yada.

## What it does

Everything here is a setting, and with every setting switched off X looks exactly as X made it. This is what a fresh install changes:

| | A fresh install |
| --- | --- |
| **Hides** | Grok, everywhere. Explore, Calls, Premium, Money, Creator Studio and Articles in X's left menu. The footer links under the right sidebar. Who to follow, Live on X, and "Discover more" under replies. |
| **Tidies** | X's left menu, condensed to fit its items. |
| **Turns on** | Reply filters, the bot filter, Why this post?, account age on hover cards, Clean copy link, Copy as Markdown and View Archived. |
| **Leaves off** | Everything else, until you turn it on. |

### Filter the replies

Replies are the noisiest part of X, so this is where Eleven does the most. On a post's page it highlights replies from people you follow (and people who follow you) and folds away the kinds you choose:

- unverified accounts
- new accounts, under 90 days unless you pick another age
- replies posted faster than anyone could have typed them
- accounts that follow thousands and are followed by few
- requests to @bot, and its answers

Each folded reply leaves one line that says why ("replied in 2s", "unverified", "3 weeks old") with a "show" link, and three or more in a row fold into a single line. Your own replies, the author's thread, and anyone the author answered are left alone. The first three filters are on by default. In the settings this is called Reply triage.

If folding is more than you want, pick Label instead. The reply stays as it is, with the reason on a line above it ("account is 3 weeks old").

On a busy post I mostly want to know whether anyone I follow weighed in. When someone has, a line under the post says so: "People you follow · 4". Click it and only their replies stay, with the author's, your own and whatever they were answering. Click again and everything is back. While only their replies are showing, X's next batch of replies waits until you ask for it with "Show more replies", so X isn't loading page after page of replies you won't see. This one is on X's old version only for now.

<p align="center"><img src="assets/screenshots/reply-triage.png" width="600" alt="Made-up replies under a post: two folded to a line marked &quot;flagged as AI slop&quot;, one marked &quot;replied in 2s&quot;, each with a &quot;show&quot; link, and two people's replies left open, one with the blue stripe of someone you follow"></p>

### Bots and AI slop

Eleven collapses posts from accounts that have been flagged for spam or AI-written replies, in timelines, search and replies. The list comes from [Clankwall](https://clankwall.vogel.dev) and [Blocked for AI Reply](https://blockedforaireply.levels.io), compiled once a day. A flag isn't proof, so a flagged post collapses to one line with "show" on it, and people you follow are never filtered. You can also have it only label them. The FAQ says [which accounts it catches](#faq). On by default.

### Word filters

X's muted words make a post vanish, with no way to see what went. Eleven folds a match to a line that says what it matched ("matches “giveaway”") and has "show" on it.

Add words or phrases on the Filters page, one at a time, and each gets its own row. A word matches whole words and ignores capitals, so `ai` won't catch "said". Two checkboxes on its row change that: "Match capitals" (`US`, not "us") and "Inside longer words" (`coin` also catches "bitcoin"). If you know regular expressions, an entry wrapped in slashes is read as one, like `/airdrop|giveaway/i`. Filters apply in Home, lists and the replies under a post, including posts from people you follow. Your own posts, the post you opened and search results are left alone. The list stays on this device.

<p align="center"><img src="assets/screenshots/word-filters.png" width="820" alt="The Filters settings page at Word filters: Label, Collapse and Hide for matching posts, a box to add a word or phrase, and five entries, each with a Match capitals and an Inside longer words checkbox"></p>

### Reposts, per person

Some people write great posts and repost everything they see. X lets you turn one person's reposts off from their profile. Eleven can fold them to a line instead, so you can still open the good ones.

Switch on Reposts and quotes under Filters first. Then point at any repost, click "Reposts from @name" at its top right, and choose Show, Collapse or Hide for that one person. Their own posts and replies aren't affected. Your rules are listed on the People page.

Once it's on, everyone's reposts in Home and lists collapse unless you set Reposts to Show. Quote posts can collapse or hide too. Off by default.

The same goes for one person's quote posts, or for everything they write. Open a post's ⋯ menu and pick "Rules for @name". Setting Posts to Collapse or Hide quiets that person wherever Eleven filters, except on their own profile. Nothing is sent to X, so it isn't a mute and they can't tell. The row is on X's old version only for now, but a rule you've set applies on both.

<p align="center"><img src="assets/screenshots/reposts-per-person.png" width="600" alt="A made-up repost with &quot;Reposts from @noahwalks&quot; at its top right and a small menu offering Default, Show, Collapse and Hide, with Collapse picked and two more reposts folded to a line"></p>

### See what got filtered

A filter can label a post, collapse it to one line or hide it. Collapsing is the default, so you can always click "show". If you'd like to check up on the filters, the Filters page keeps a list of every post Eleven folded or hid since the page loaded, with the reason and a Restore button.

### Why this post?

In For you, posts X suggested get a small circled question mark after the timestamp. Point at it and it says why the post is there: "popular in your interests", or "based on what you engage with". Posts from people you follow get no mark. On by default.

### Copy as Markdown

A post's Share menu gets "Copy as Markdown" and "Save as Markdown". You get the post with its links, media, quoted post and Community Note. From a thread's page you get the author's whole thread, and from an article's page the full article. On a post's own page you also get "Copy with replies as Markdown" and "Save with replies as Markdown", which include every reply X has loaded so far in X's order, leaving out ads and replies Eleven filtered. Good for notes, or for giving a thread to an AI. On by default.

<p align="center"><img src="assets/screenshots/copy-as-markdown.png" width="600" alt="The Share menu on a post's own page, ending with four rows: Copy as Markdown, Save as Markdown, Copy with replies as Markdown and Save with replies as Markdown"></p>

### Archived links

Link cards get a "View Archived" link, which opens a saved copy of the article on a web archive. It ships with Archive.ph and Archive.org, and you can add any service that takes a link in its address. With one service the link opens it directly, and with more you get a small menu. On by default for news sites, and you can switch it to all links.

<p align="center"><img src="assets/screenshots/archived-links.png" width="600" alt="A news post's link card with &quot;View Archived&quot; at the right of the &quot;From theverge.com&quot; line, and a small menu under it offering Archive.ph and Archive.org"></p>

### Hide Grok and whatever else you never use

Each of these is its own switch, so you can hide one thing and keep the thing next to it:

- **Grok:** its menu item and floating button, its buttons on posts, Profile Summary on profiles and profile cards, image generation in the composer, and summaries at the top of search.
- **X's left menu:** any item in it, and the menu itself at its default width, condensed, or icons only.
- **The right sidebar:** Who to follow, What's happening, Today's News, Live on X and sports scores, the footer links, or the whole sidebar. Whatever you keep can be condensed too: a narrower column with tighter cards, which leaves more room for posts.
- **Timelines and post pages:** the post box above Home, Who to follow and other prompts in timelines, and under a post the reply box, the reply order menu, "View quotes" and "Discover more".

<p align="center"><img src="assets/screenshots/menu-and-sidebar.png" width="820" alt="The Menu and sidebar settings page: each item in X's left menu with an eye to show or hide it, and the menu width set to Condensed"></p>

### Customize post menus

Hide the rows you never use in a post's ⋯ and Share menus, and drag the rest into your own order. It's on by default, but nothing moves until you arrange something.

<p align="center"><img src="assets/screenshots/post-menus.png" width="820" alt="The Post menus settings page: the rows of a post's ⋯ menu, each with a drag handle and an eye, three of them hidden"></p>

### The Home feed

If your feed is noisy, my first suggestion is the Following tab, newest first. The Home feed page has one button for it, "Catch up with people you follow", which turns on the three settings it takes: Open Home on Following, Recent order and Catch-up. For you stays a click away.

- **Following order.** Popular (X's ranking) or Recent (newest first). X's by default. Recent is a default, not a lock: pick Popular in X's own sort menu on the Following tab and you get Popular in that tab until you pick Recent again or close it. If the posts on screen were loaded newest first, a note offers to reload. While Eleven is keeping the feed newest first, X's menu shows its check on Recent. The menu part is on X's old version only for now.
- **Open Home on Following.** Instead of For you. Off by default.
- **Hide the For you tab.** Off by default.
- **Replies to strangers.** X adds a reply to Home when someone you follow writes one, even when they're answering someone you don't follow. This collapses or hides those, along with the post being answered. Off by default.
- **Catch-up.** Remembers the newest post you read in Following. Next visit, a divider says "You're caught up" where the new posts end, and it can dim the ones you've seen. It needs Following in Recent order, because X's Popular order reshuffles on every load. Off by default.

### And the rest

| Setting | What it does | Fresh install |
| --- | --- | --- |
| Account age on hover cards | Point at a name to see where the account says it is ("Austin, TX") and when it joined ("Joined Jun 2007 · 19 years old"). If it follows thousands of people and almost nobody follows back, it says that too. | On |
| Clean copy link | Copy link gives the plain link to a post, without X's tracking codes. | On |
| Counts | Replies, reposts, likes, bookmarks, views and followers can each be shown, shown on hover, or hidden. The buttons keep working. X took view counts out of timelines; Eleven puts them back where they were, after the like button. | Shown |
| Fewer "Show more" links | On Home and on a post's page, shows a long post or reply in full when it's only a little over X's cut-off. You pick how much, from 1.5× to 4× the part X shows. | Off |
| Reply order | Relevant, Recent or Likes for the replies under every post. | X's own |
| Full timestamps | "Sep 23, 4:24 PM" instead of "2h". | Off |
| Article date at the top | An article's date and age under its title ("Dec 3, 2026 · 4 days ago"). X only shows it at the very end. | On |
| Content width | From 600 to 1000px, with photos and videos at normal size or filling the width. | 600px |
| Video speed | Every video starts at the speed you pick, from 0.75× to 2×. You can still change it per video. | Off |

### The settings

The settings open over X's content and the feed underneath keeps its place. There are three ways in:

- The **Eleven** link in X's left menu
- The Eleven button in your browser's toolbar
- `g` then `x` on X.com, next to X's own `g` shortcuts

There's a search box at the top. Rows that are hard to picture have a small `?` mark, and pointing at it shows a sketch of the thing on X.com. Everything can be exported to a file and imported somewhere else.

<details>
<summary><strong>Every settings page, and what's on it</strong></summary>

<br>

| Group | Page | What's there |
| --- | --- | --- |
| Interface | Menu and sidebar | Items in X's left menu (Explore, Chat, Calls, Premium, Money, Creator Studio, Articles, History, the floating chat button, and Eleven's own link), the menu's width, each module of the right sidebar and its footer links, and the sidebar's width. |
| Interface | Posts and counts | The post box above the Home timeline, Who to follow and prompts in timelines, and on post pages the reply box, the reply order menu, the "View quotes" link and "Discover more". The reply order for every post, and the counts under posts. |
| Interface | Post menus | The ⋯ and Share menu editor. |
| Interface | Grok | Each place Grok shows up, hidden or shown. |
| Feed | Home feed | Following in Popular or Recent order, an option to open Home on Following, and one to hide the For you tab. Catch-up (and dimming posts you've seen) and Why this post?. |
| Feed | Filters | Bots and AI slop, Replies to strangers, Reposts and quotes, Reply triage and its filters, and the list of filtered posts. Each filter can collapse or hide. |
| Read and share | Reading | Content width, media size, Fewer "Show more" links, full timestamps, the article date at the top, account age on hover cards and video speed. |
| Read and share | Links and sharing | Clean copy link, Copy as Markdown, and Archived links with your list of services. |
| Manage | People | Your rules for single accounts. |
| Manage | Eleven | The off switch, the shortcut, a settings file to export or import, and Reset. |

</details>

## How Eleven stays on X's good side

In recent years some people had their X accounts suspended after using extensions that sent their own requests to X or acted on their behalf. Eleven does neither. Hard pass. Here's the full list of what it does, including the parts that go beyond reading.

**It reads.** X's page asks X's servers for posts. Eleven sits in the page and reads those same responses as they arrive, which is how it knows an account's age or whether a post is a repost. On X's new client some posts can arrive with the page itself instead, so Eleven looks those up in what X's code already has in memory, without changing anything there. It never asks X for anything itself. (It can open X.com in a tab: once after you install it, and when you click "Open settings" from another site. That's the same as you opening it.)

**It never acts on your account.** It never likes, follows, blocks, mutes, or posts. Eleven presses something of X's in only two places, and neither touches your account. Open Home on Following (off by default) selects X's Following tab when Home opens on For you, the same tab switch you would make. And after you pick one of Eleven's own rows in a post's Share menu or ⋯ menu, it closes that menu with an Escape key event.

**It adjusts two requests X was already sending.** If you put Following in Recent order, or pick a reply order other than X's own, Eleven changes that one parameter on X's own request, the same value X's own sort menus send. Both are off until you choose them.

**It edits one response, on your machine.** Fewer "Show more" links (off by default) moves a long post's full text, which X already sent, into the place of its preview before X's code reads it. Nothing leaves your browser. If anything about the response looks unexpected, Eleven leaves it alone.

**It slows X down when it has made the page short.** Folding posts shrinks the feed and X's infinite scroll responds by fetching page after page. That burst could look automated. So after four automatic loads in twenty seconds, Eleven holds X's next request and shows a "Show more posts" button. Click it and the request goes out unchanged. The "People you follow" view of replies does the same from its first load, for the same reason. Eleven never drops one of X's requests and never invents one.

**It downloads one file, from GitHub.** While the bot filter is on, Eleven fetches the list of flagged accounts once a day (retrying hourly if a download fails) from this repository's `lists` branch. That request goes to GitHub, without cookies, and never to X or to the people who keep the lists.

**It leaves ads alone.** Eleven doesn't hide or filter ads, on purpose.

That said, none of this is a guarantee. X decides what it allows, and I can't promise how X treats any extension. Everything Eleven does is on this list, and the code is here to check.

## Privacy and permissions

Eleven collects nothing and sends nothing to me or to anyone else. Your settings stay in your browser's own storage. The only thing it downloads is the bot list, from GitHub, once a day. The full version is in [PRIVACY.md](PRIVACY.md).

It asks for two permissions:

| Permission | Why |
| --- | --- |
| `storage` | Saves your settings. |
| `https://x.com/*` | Runs Eleven on X.com. It has no access to any other site. |

Those are the only two. Eleven can't see your tabs, your history or other websites.

## Browser support

- **Firefox** 142 or later, and Firefox-based browsers such as Zen
- **Chrome** 123 or later. Other Chromium browsers that install from the Chrome Web Store should work, but I only test in Chrome.
- **Desktop only.** There is no mobile version.

### X's new client

X is moving accounts to a rewritten web client. Eleven runs on both, but not all of it has made the move yet.

On the new one you get the reply filters, the bot filter, word filters, reposts and rules per person, the Following settings (Recent order, opening Home on Following, hiding For you), Catch-up's divider and dimming, hiding Grok (in the menu, on posts, on profiles and on hover cards), and the left menu (hiding items and changing its width). Three parts of those haven't made the move: the "People you follow" view of replies, X's own sort menu winning over Recent order, and the "Rules for @name" row in a post's menu, though a rule you already set still applies. The filters work in Home, lists, search, under posts and in a profile's replies and reposts, but not on a list pinned to Home yet. If you open a post straight from a link, X may send its first replies along with the page itself. Eleven looks those up in what X's own code has loaded, but I haven't been able to try that on a real page yet, so some may stay unfiltered.

Everything else says "Not on X's new version yet" in the settings, and whatever you had set for it is kept for when it gets there.

## FAQ

**Can this get my account suspended?**
Eleven is designed around not giving X a reason: it sends nothing to X and never acts on your account. But nobody outside X can promise what X will do, so I won't. Read [how it works](#how-eleven-stays-on-xs-good-side) and decide for yourself.

**Does it block ads?**
No, and it won't. Ads are X's business, and leaving them alone is part of staying on X's good side. If ads bug you, X sells plans with fewer of them. Don't be a cheap ass.

**Why is there a "Show more posts" button at the bottom of my feed?**
A filter folded enough posts that X started loading pages in quick succession. Eleven holds X's next load until you ask for it. Turn the filters off and the button never appears.

**Which accounts does the bot filter catch?**
By default, accounts Clankwall flagged repeatedly, plus the accounts Blocked for AI Reply lists as confirmed or likely ("likely" ones were blocked without a review). A second setting adds accounts Clankwall flagged only once or twice.

**The bot filter hid someone it shouldn't have.**
Click "show" on the line, or open Filters → Review and click Restore. Following someone exempts them. The flags belong to Clankwall and Blocked for AI Reply. Eleven recompiles its list from theirs every day, so a removal there reaches you the next day.

**Do my settings sync?**
Settings sync through your browser account if you have sync turned on. Rules for single accounts, your archive services and your menu arrangement stay on the device, and the settings file under Eleven → Backup carries all of it.

**Does it work with other X extensions?**
Usually. Two extensions hiding the same thing is harmless, and Eleven is tested alongside uBlock Origin.

## Help and contributing

Found a bug, or something X changed that Eleven hasn't caught up with? [Open an issue](https://github.com/jaredatch/eleven-for-x/issues). Pull requests are welcome too.

[CONTRIBUTING.md](CONTRIBUTING.md) has the setup, the commands, the ground rules, and the short list of things Eleven won't do. Each feature is one folder under `src/features/`, and [AGENTS.md](AGENTS.md) explains how the pieces fit together.

## Install from source

You can build Eleven yourself instead of installing it from a store. It takes about a minute, and you need Node 24 (24.15 or later).

```sh
git clone https://github.com/jaredatch/eleven-for-x.git
cd eleven-for-x
npm ci
npm run build
```

That writes the extension to `dist/`. The same folder loads in both browsers.

- **Firefox:** open `about:debugging#/runtime/this-firefox`, click "Load Temporary Add-on", and pick `dist/manifest.json`. It stays until you restart Firefox.
- **Chrome:** open `chrome://extensions`, turn on Developer mode, click "Load unpacked", and pick the `dist` folder.

## Credits

Eleven learned from Control Panel for Twitter and twitter-web-exporter, and its bot filter uses lists kept by Clankwall and Blocked for AI Reply. [ATTRIBUTIONS.md](ATTRIBUTIONS.md) has the details.

## License

[MIT](LICENSE). Changes are in [CHANGELOG.md](CHANGELOG.md).

---

Eleven is an independent project. It is not affiliated with, endorsed by, or sponsored by X Corp. X is a trademark of X Corp.
