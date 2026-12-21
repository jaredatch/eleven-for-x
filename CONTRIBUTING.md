# Contributing to Eleven

Thanks for looking. Bug reports, fixes and ideas are all welcome. For anything bigger than a fix, open an issue first so we can talk it through before you write code.

## Setup

You need Node 22.22.2 or later (24 recommended), and Firefox or Chrome.

```sh
git clone https://github.com/jaredatch/eleven-for-x.git
cd eleven-for-x
npm ci
npm run dev        # rebuilds dist/ on every change
npm run firefox    # or: npm run chrome
```

`npm run firefox` and `npm run chrome` open a browser with `dist/` loaded. Sign in to X there, or load `dist/` in your own browser as the [README](README.md#install-from-source) describes. For a Firefox other than the default one, set `WEB_EXT_FIREFOX`, for example `WEB_EXT_FIREFOX=firefoxdeveloperedition npm run firefox`.

Before you open a pull request:

```sh
npm run check      # typecheck, build, lint, tests
```

`npm run format` fixes most of what the linter complains about.

## The ground rules

Eleven's pitch is that it gives X no reason to object to it. These rules are how it does that, so a change that breaks one won't be merged, however useful it is.

- **Observe, never originate.** Eleven reads what X already fetched. It never sends its own request to X, never likes, follows or blocks for the reader, and doesn't press X's buttons. The standing exceptions, none of them acting on the account: Open Home on Following (off by default) selects X's Following tab, Copy as Markdown closes X's Share menu with an Escape key event, two settings change one parameter on a request X was already sending (the Following order and the reply order), and Fewer "Show more" links edits one response on its way to X's code. The [README](README.md#how-eleven-stays-on-xs-good-side) lists them in full.
- **Don't touch ads.** No ad hiding or filtering.
- **Filtered posts collapse by default.** Hiding is opt-in, and any feature that shortens the feed has to pace X's loading (`pace` in the feature's `page()`).
- **Never match visible text.** X is in 40+ languages. Use `data-testid`, roles, URL patterns, icon paths, or data from X's responses.
- **No `innerHTML`.** Build DOM with `h()` from `src/core/dom.ts`.
- **No new permissions** without a very good reason. Each one makes every Chrome user re-approve the extension.
- **Don't copy code** from proprietary or GPL projects. MIT code is fine when its copyright notice and license go in [ATTRIBUTIONS.md](ATTRIBUTIONS.md).

[AGENTS.md](AGENTS.md) has the reasoning behind each rule and a map of the code. It is written for coding agents but reads fine for people.

## Adding or changing a feature

A feature is one folder, `src/features/<id>/`, declared with `defineFeature`. Register it in `src/features/index.ts`, add its stylesheet to `src/features/styles.css`, and place it on a settings page in `src/ui/settings/pages.ts`. The tests fail if you forget any of the three.

Tests cover the pure logic: settings, routes, what Eleven extracts from X's responses, and each feature's helpers. Add one when you add logic like that.

DOM work can't be tested that way, so check it on X.com yourself, signed in, in light and dark. Say in the pull request what you checked and in which browser.

## Commits

[Conventional Commits](https://www.conventionalcommits.org/), imperative: `feat(grok): hide Grok image buttons`.

## What will be declined

- Hiding or filtering ads
- Automation: auto-like, auto-follow, mass block, anything that acts for the reader
- Anything that needs Eleven to send its own requests to X
- Bundling archive services beyond general web archives. Readers add their own in the settings.
- Support for X's rewritten web client in small pieces. That work is planned as one change, so please open an issue before starting on it.

## Releasing

For maintainers.

1. Run `npm version <version> --no-git-tag-version`. It sets the version in `package.json` and the lockfile, and the manifest takes its version from `package.json` at build time.
2. In `CHANGELOG.md`, give the release its date and write the entry for readers.
3. Run `npm run check`.
4. Commit (`chore(release): 1.0.0`), tag `v1.0.0`, and push both.
5. Pushing the tag runs the Release workflow, which builds the zips and attaches them to a draft GitHub release with the changelog entry as its notes:
   - `eleven-<version>-chrome.zip` for the Chrome Web Store
   - `eleven-<version>-firefox.zip` for addons.mozilla.org
   - `eleven-<version>-source.zip`, the source AMO asks for because the scripts are bundled

   The two extension zips hold the same scripts. Only `manifest.json` differs: each store gets the keys its browser reads.
6. Run `npm run stores submit -- --notes <file>`. It downloads those zips from the draft and submits them to both stores, with the changelog entry as AMO's release notes and `<file>` as its notes for reviewers. Both go live by themselves once they pass review. If one store fails, fix the cause and run it again: a store that already has the version isn't sent it twice.
7. Read the draft GitHub release over and publish it.

`npm run stores status` shows what each store is serving and reviewing. Both commands need a `.env.local`: `.env.local.example` says what goes in it. Listing text, screenshots and Chrome's privacy answers are still edited in the store dashboards.

To build the zips on your own machine, run `npm run release`. They land in `release/`, and the builds that were zipped stay in `release/chrome` and `release/firefox`, so load those unpacked for a last look before tagging.

The zips are deterministic: the same sources and the same Node version give the same bytes, so the files from the workflow and from your machine should have matching hashes.
