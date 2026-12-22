// Builds the pre-filled GitHub issue URL for "Report a problem" (.github/ISSUE_TEMPLATE/bug.yml).
// Only Eleven's version, the browser, and X's client go in the link: never account info, page
// addresses, handles or settings. Nothing is sent on its own; the reader reviews and submits.
import type { XClient } from '../x/client.ts';

/** New-issue page on this repository (see `bugs.url` in package.json). */
export const ISSUES_URL = 'https://github.com/jaredatch/eleven-for-x/issues/new';

/** Exact option labels of the `client` dropdown in `.github/ISSUE_TEMPLATE/bug.yml`. */
const CLIENT_OPTION: Record<XClient, string> = {
  old: 'Old client',
  new: 'New client',
};

export interface ReportInfo {
  version: string;
  client: XClient;
  /** Browser name and version (e.g. from `detectBrowser`); omitted from the URL when unknown. */
  browser?: string;
}

/**
 * Simple browser and major version from a User-Agent string. Firefox and Chrome are what Eleven
 * targets; forks such as Zen, Edge or Brave report their base. Returns undefined when unknown.
 */
export function detectBrowser(userAgent: string): string | undefined {
  const firefox = userAgent.match(/Firefox\/(\d+)/);
  if (firefox) return `Firefox ${firefox[1]}`;
  const chrome = userAgent.match(/(?:Chrome|Chromium)\/(\d+)/);
  if (chrome) return `Chrome ${chrome[1]}`;
  return undefined;
}

/** Builds a new-issue URL that pre-fills `bug.yml` by field id. */
export function reportUrl({ version, client, browser }: ReportInfo): string {
  const url = new URL(ISSUES_URL);
  url.searchParams.set('template', 'bug.yml');
  const trimmedVersion = version.trim();
  if (trimmedVersion) url.searchParams.set('eleven', trimmedVersion);
  const trimmedBrowser = browser?.trim();
  if (trimmedBrowser) url.searchParams.set('browser', trimmedBrowser);
  url.searchParams.set('client', CLIENT_OPTION[client]);
  return url.href;
}
