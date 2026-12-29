# Changelog

What changed in each release of Eleven, written for people who use it. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow [Semantic Versioning](https://semver.org/).

## [Unreleased]

## [1.3.0] - 2026-12-29

### Filters

- **Word filters**: your own words and phrases. A post in Home or a list, or a reply under a post, whose text matches one folds to a line that names the match, with "show" on it. A word matches whole words and ignores capitals, and each has two checkboxes to change that: "Match capitals" and "Inside longer words". An entry wrapped in slashes is read as a regular expression. Your own posts, the post you opened and search results are never filtered. The list stays on this device and travels with Export and Import.
- **Rules for one person**: quiet someone without muting them on X. "Rules for @name" in a post's ⋯ menu sets what happens to that person's posts, their reposts and their quote posts, each on its own, and the People page lists every rule. The row can be hidden or moved in Post menus. It is on X's old version only for now; rules you've set apply on both.
- **Label**, a third choice beside Collapse and Hide for the bot filter, reply triage and word filters. The post stays as it is, with the reason on a line above it ("account is 12 days old", "account flagged as AI slop").
- **Reply triage** has a "People you follow" view. When someone you follow has replied to a post, a line under it says how many. Click it and only their replies stay, along with the author's, your own and whatever they were answering. Click again and everything is back. While the view is on, X's next batch of replies waits for "Show more replies". Not on X's new version yet.

### Feed

- **Following order**: with Recent chosen, picking Popular in X's own sort menu now wins in that tab until you pick Recent again or close it. Before, the pick did nothing and X's menu showed Popular while the feed was newest first. The check in X's menu now sits on the order you are getting. Not on X's new version yet.
- **Catch up with people you follow**: one button at the top of the Home feed page that turns on Open Home on Following, Recent order and Catch-up together. For you stays a click away.
- **View counts are back under posts.** X stopped showing them in timelines but still sends the number, so Eleven draws it where it was, after the like button, in Home, lists, search, profiles and replies. It is the Views row in Counts: Show (the default), On hover, or Hide, which is how X has it now. The number isn't a link to the post's analytics, and ads are left as X draws them. Not on X's new version yet.

### X's new client

- **Following** works there now: Recent order, Open Home on Following, and hiding the For you tab.
- **Catch-up** too: the "You're caught up" divider and dimming the posts you've seen. With both in place, the "Catch up with people you follow" button works there as well.
- Word filters and rules for one person apply on both versions.

### Read and share

- **Copy as Markdown**: on a post's own page, the Share menu now also offers "Copy with replies as Markdown" and "Save with replies as Markdown". They include every reply X has loaded so far in X's order, with answers under each reply, leaving out ads and anything Eleven's filters folded (unless you clicked "show" or Restore). Both rows can be hidden or reordered in Post menus.
- **Account age on hover cards** now also shows where the account says it is, on a line of its own above the joined date, when it has filled that in. It is the location from the profile, in the account's own words. Each line has a small icon, like the ones on a profile. Not on X's new version yet, like the rest of the feature.

### Fixed

- With Open Home on Following on, changing another Following setting switched you back to Following even after you'd picked For you.
- Catch-up counted posts as read that you couldn't have read: ones under Eleven's open settings, and ones a filter had collapsed to a line. A post now counts once its content is showing.
- Reply triage's line under a post ("3 replies hidden · show") went away once you opened one of the post's photos and closed it again.
- Your Lists page (More → Lists) was an empty column while "Who to follow and prompts in timelines" was hidden, which it is by default. Modules are now looked for only among posts: on Home, a profile's post tabs and a list's own timeline.

## [1.2.0] - 2026-12-23

### X's new client

X is moving accounts to a rewritten web client. Until now Eleven switched itself off there. It now runs on both, starting with the parts that matter most:

- **Reply triage**, **Bots and AI slop** and **Reposts and quotes**, in Home, lists, search, under posts and in a profile's replies and reposts.
- **Grok** hidden in the menu, on posts, on profiles and on profile cards.
- **Left menu** items and the floating chat button can be hidden, and the menu can be condensed or icons-only.
- Eleven's own link in X's menu, and its settings. What hasn't made the move says "Not on X's new version yet", and anything you had set for it is kept.
- On the new client some posts can arrive with the page itself. Eleven reads those from what X's code already has in memory. It still sends nothing to X, and the README and privacy page now say this too.

### Interface

- **Grok**: the Profile Summary button at the top of a profile goes with the one on profile cards, on both of X's clients.
- **Report a problem**, in the settings and the toolbar popup: opens a form on GitHub with your Eleven version, browser and version of X filled in. Nothing is sent until you submit it.

### Fixed

- A post is never folded over something X left out. A missing blue check, follow or follower count used to be read as "no".
- Ads are left alone by every filter, on purpose now rather than by luck.
- With replies set to Hide, the "N replies hidden" count was off after restoring a reply or moving to another post.
- A group of collapsed replies you opened stays open when you scroll away and back.
- A repost goes by the person named on it. With two people reposting the same post, the wrong one's rule could apply.

## [1.1.0] - 2026-12-21

### Interface

- **Condensed sidebar**: the right sidebar at 290px instead of 350px, with tighter spacing in its cards, smaller headings, avatars and buttons, and bios in smaller type. With a wider content width set, the posts get the room and the page stays as wide as it was.
- **Footer links** in the right sidebar (Terms, Privacy, Cookies and the rest) can be hidden, and are by default.
- **Articles** in X's left menu is now hidden by default. If you never changed these two, they disappear with this update: bring either back under Menu and sidebar.

### Read and share

- **Article date at the top**: an article's date and age under its title ("Dec 3, 2026 · 4 days ago"). X only shows the date after the last line. On by default.

### Fixed

- With any Layout option set, the first post or profile opened after loading X made the page jump: the menu slid to the middle of the window for a moment, then back. The page now holds its width while X loads.
- On a post's page, replies answering a collapsed or hidden reply were left on their own, with nothing above them to say what they answered. They now go with it and come back when you show it.
- **Fewer "Show more" links** skipped every reply and did nothing on a post's page. It now covers both.

## [1.0.0] - 2026-12-05

The first public release, for Firefox 142+ and Chrome 123+ on desktop.

### Feed

- **Catch-up** marks where you left off in Following with a "You're caught up" divider, and can dim posts you've already seen.
- **Following** in Popular or Recent order, with options to open Home on Following instead of For you and to hide the For you tab.
- **Fewer "Show more" links** shows a long post in full on Home when it is only a little over X's cut-off.
- **Why this post?** marks posts X suggested in For you and says why when you point at the mark.

### Filters

- **Bots and AI slop** collapses or hides posts from accounts flagged for spam or AI-written replies, using a list compiled daily from Clankwall and Blocked for AI Reply.
- **Reply triage** highlights replies from people you follow and filters replies from unverified accounts, new accounts, inhumanly fast repliers, mass followers and @bot requests.
- **Reposts and quotes** collapses or hides them in Home and lists, with a rule for any one person set from one of their reposts.
- **Replies to strangers** filters replies to people you don't follow that X adds to Home.
- Every filtered post leaves a line that says why, with "show". The Filters page lists what was caught and can restore any of it.
- When filters shorten the page, Eleven paces X's loading: after a few automatic loads, more posts wait for a "Show more" button.

### Interface

- **Grok**: its menu item and floating button, buttons on posts, Profile Summary on profile cards, image generation in the composer, and search summaries.
- **Menu and sidebar**: any item in X's left menu, a condensed or icons-only menu, and each module of the right sidebar or the whole sidebar.
- **Posts and post pages**: the post box on Home, suggestions in timelines and under replies, the reply box, the reply order menu and "View quotes" on post pages, and a reply order (Relevant, Recent or Likes) for every post.
- **Counts**: replies, reposts, likes, bookmarks, views and followers, each shown, shown on hover, or hidden.
- **Post menus**: hide and reorder the rows of a post's ⋯ and Share menus.

### Read and share

- **Copy as Markdown** and **Save as Markdown** in a post's Share menu, for a post, an author's whole thread, or an article.
- **Archived links** adds "View Archived" under link cards, opening a saved copy on Archive.ph, Archive.org, or a service you add.
- **Clean copy link** removes X's tracking codes from copied post links.
- **Layout**: a content column up to 1000px wide, with media at normal size or filling the width.
- **Full timestamps**, **account age on hover cards**, and a default **video speed**.

### Settings

- A settings view inside X.com, opened from the Eleven link in X's left menu, the toolbar button, or `g` then `x`.
- Drawn previews on settings rows and on the two post-menu sections (the circled `?` after a label) showing where X's controls and Eleven's additions appear on X.com.
- Export, import and reset. Settings sync through your browser account. Rules for single accounts, archive services and menu arrangements stay on the device.

### Good to know

- Eleven makes no requests of its own to X and never likes, follows or blocks for you. The README lists everything it does.
- Eleven supports X's current web client. On the rewritten client X is rolling out, it switches itself off and says so.
- Eleven does not hide or filter ads.

[Unreleased]: https://github.com/jaredatch/eleven-for-x/compare/v1.3.0...HEAD
[1.3.0]: https://github.com/jaredatch/eleven-for-x/releases/tag/v1.3.0
[1.2.0]: https://github.com/jaredatch/eleven-for-x/releases/tag/v1.2.0
[1.1.0]: https://github.com/jaredatch/eleven-for-x/releases/tag/v1.1.0
[1.0.0]: https://github.com/jaredatch/eleven-for-x/releases/tag/v1.0.0
