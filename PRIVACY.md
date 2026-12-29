# Privacy

Eleven collects nothing. It has no server, no analytics and no account, and it sends nothing about you to its developer or to anyone else.

## What stays in your browser

- **Your settings** are saved with the browser's extension storage (`storage.sync`). If you have sync turned on in Firefox or Chrome, the browser copies them to your other devices through your own browser account. Eleven's developer never sees them.
- **Per-device data** is saved in `storage.local` and never synced: your rules for single accounts (an X account id and handle for each), your word filters, your archive services, your arrangement of the post menus, where you left off in Following, how many posts each filter has caught, the downloaded bot list, and which of X's web clients the last page was on.
- **A small cache on X.com.** So that settings apply before the page paints, Eleven keeps a copy of which options are on in X.com's own page storage in your browser, along with your X accent color, the shapes of X's menu icons and the width of X's menu, which it needs to draw its own menu link to match and to keep the page from moving as it loads. X's scripts could read that copy, the same way they could notice any extension that changes the page. Eleven doesn't send it anywhere. One more note is kept there for a single tab: if you pick Popular in X's own sort menu while Eleven has Following in Recent order, the tab remembers that pick until you pick Recent again or close it.

What Eleven reads from X's responses, or from what X's page has already loaded (posts, authors, counts), is used in the page while it is open and is not saved. The exceptions are the ones listed above: the account ids in rules you make, and the position Catch-up remembers.

On the Eleven page of the settings, Export and Import carry your settings, rules, word filters, services and menus in a file you keep, and Reset returns them to the defaults. Removing the extension erases its storage. The small cache on X.com stays until you clear X.com's site data.

## The one download

While the bot filter is on, Eleven downloads a list of flagged X account ids from this repository's `lists` branch on GitHub (`raw.githubusercontent.com`), once a day (a failed download is tried again an hour later). The request carries no cookies and nothing about you or your X account. Like any download, it shows GitHub your IP address. [GitHub's privacy statement](https://docs.github.com/en/site-policy/privacy-policies/github-general-privacy-statement) covers what GitHub does with that.

Matching happens in your browser. Eleven never tells anyone which accounts you see.

## Links you open

"View Archived" opens the article's address on the archive service you picked, in a new tab. That service sees the address and your visit, as it would if you pasted the link there yourself. Nothing is sent until you click.

## X

Eleven makes no requests of its own to X. It runs inside X.com, which you are already using under X's own privacy policy.

## Changes

If Eleven ever starts handling data differently, this file changes in the same release and the change is noted in [CHANGELOG.md](CHANGELOG.md).

Questions: open an issue at https://github.com/jaredatch/eleven-for-x/issues.
