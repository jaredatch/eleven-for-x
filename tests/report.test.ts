import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { detectBrowser, ISSUES_URL, reportUrl } from '../src/core/report.ts';
import { UNSUPPORTED, type XClient } from '../src/x/client.ts';

describe('detectBrowser', () => {
  it('reads Firefox and Chrome major versions, including forks', () => {
    expect(
      detectBrowser(
        'Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:145.0) Gecko/20100101 Firefox/145.0',
      ),
    ).toBe('Firefox 145');
    // Firefox patch releases and Zen report their Firefox major version.
    expect(
      detectBrowser(
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:136.0) Gecko/20100101 Firefox/136.0.2',
      ),
    ).toBe('Firefox 136');
    expect(
      detectBrowser(
        'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/135.0.0.0 Safari/537.36',
      ),
    ).toBe('Chrome 135');
    // Edge and Brave report their Chromium base.
    expect(
      detectBrowser(
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36 Edg/134.0.0.0',
      ),
    ).toBe('Chrome 134');
    expect(
      detectBrowser(
        'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chromium/133.0.0.0 Safari/537.36',
      ),
    ).toBe('Chrome 133');
  });

  it('returns undefined when the browser is unknown', () => {
    expect(
      detectBrowser(
        'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.3 Safari/605.1.15',
      ),
    ).toBeUndefined();
    expect(detectBrowser('Mozilla/5.0 (darwin) jsdom/30.1.1')).toBeUndefined();
    expect(detectBrowser('')).toBeUndefined();
    expect(detectBrowser('Firefox/')).toBeUndefined();
  });
});

describe('reportUrl', () => {
  it('fills template, version, browser and client for both X clients', () => {
    const oldUrl = new URL(reportUrl({ version: '1.2.0', browser: 'Firefox 145', client: 'old' }));
    expect(`${oldUrl.origin}${oldUrl.pathname}`).toBe(ISSUES_URL);
    expect(Object.fromEntries(oldUrl.searchParams)).toEqual({
      template: 'bug.yml',
      eleven: '1.2.0',
      browser: 'Firefox 145',
      client: 'Old client',
    });

    const newUrl = new URL(reportUrl({ version: '1.2.0', browser: 'Chrome 135', client: 'new' }));
    expect(Object.fromEntries(newUrl.searchParams)).toEqual({
      template: 'bug.yml',
      eleven: '1.2.0',
      browser: 'Chrome 135',
      client: 'New client',
    });
  });

  it('omits browser when unknown or blank', () => {
    const unknown = new URL(reportUrl({ version: '1.2.0', client: 'old' }));
    expect(unknown.searchParams.has('browser')).toBe(false);
    expect(Object.fromEntries(unknown.searchParams)).toEqual({
      template: 'bug.yml',
      eleven: '1.2.0',
      client: 'Old client',
    });

    const blank = new URL(reportUrl({ version: '1.2.0', browser: '   ', client: 'new' }));
    expect(blank.searchParams.has('browser')).toBe(false);
  });

  it('encodes special characters safely without leaking extra parameters', () => {
    const href = reportUrl({
      version: '1.2.0-rc.1+build&extra=1#frag',
      browser: 'Chrome 135 / beta?x=y&z=1',
      client: 'new',
    });
    expect(href).not.toContain('#frag');
    const url = new URL(href);
    expect([...url.searchParams.keys()]).toEqual(['template', 'eleven', 'browser', 'client']);
    expect(url.searchParams.get('eleven')).toBe('1.2.0-rc.1+build&extra=1#frag');
    expect(url.searchParams.get('browser')).toBe('Chrome 135 / beta?x=y&z=1');
    expect(url.searchParams.get('client')).toBe('New client');
  });

  it('matches package.json bugs.url and .github/ISSUE_TEMPLATE/bug.yml field ids and options', () => {
    const pkg = JSON.parse(readFileSync('package.json', 'utf8')) as { bugs?: { url?: string } };
    expect(ISSUES_URL).toBe(`${pkg.bugs?.url}/new`);

    const yml = readFileSync('.github/ISSUE_TEMPLATE/bug.yml', 'utf8');
    const ids = new Set([...yml.matchAll(/^\s+id:\s+(\S+)\s*$/gm)].map((m) => m[1]));
    const clientBlock = yml.slice(yml.indexOf('id: client'));
    const optionsSection = clientBlock.slice(
      clientBlock.indexOf('options:'),
      clientBlock.indexOf('validations:'),
    );
    const options = [...optionsSection.matchAll(/^\s+-\s+(.+?)\s*$/gm)].map((m) => m[1]);

    for (const client of ['old', 'new'] as const) {
      const url = new URL(reportUrl({ version: '1.2.0', browser: 'Firefox 145', client }));
      for (const key of url.searchParams.keys()) {
        if (key === 'template') continue;
        expect(ids.has(key), `missing field id "${key}" in bug.yml`).toBe(true);
      }
      expect(options).toContain(url.searchParams.get('client'));
    }
  });
});

describe('Report a problem links in settings and popup', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.resetModules();
    document.body.replaceChildren();
    delete document.documentElement.dataset.elevenSettings;
  });

  it('renders working links in settings footer, Eleven page, and new-client notice', async () => {
    let activeClient: XClient = 'old';
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe() {}
        disconnect() {}
      },
    );
    vi.stubGlobal('matchMedia', () => ({ matches: false }));
    vi.doMock('../src/content/engine.ts', async (importOriginal) => {
      const actual = await importOriginal<typeof import('../src/content/engine.ts')>();
      return { ...actual, getClient: () => activeClient };
    });

    const { openSettings, toggleSettings } = await import('../src/ui/settings/view.ts');

    openSettings({ focus: 'eleven' });
    const host = document.getElementById('eleven-settings-host');
    const root = host?.shadowRoot;
    expect(root).toBeTruthy();

    // Main list footer has the link outside .detail .block.
    const listLink = root?.querySelector<HTMLAnchorElement>('.lfoot a');
    expect(listLink?.textContent).toBe('Report a problem');
    expect(listLink?.target).toBe('_blank');
    expect(listLink?.rel).toBe('noopener noreferrer');
    expect(new URL(listLink?.href ?? '').searchParams.get('client')).toBe('Old client');

    // Eleven page has the Bug report row in a .block.live section.
    const rowLink = root?.querySelector<HTMLAnchorElement>('.detail .block.live a.pill');
    expect(rowLink?.textContent).toBe('Report a problem');
    expect(new URL(rowLink?.href ?? '').searchParams.get('client')).toBe('Old client');

    // Old client has no unsupported banner.
    expect(root?.querySelector('.banner')).toBeNull();

    // Reopen on the new client: settings dim, but notice + list footer + report block stay live.
    activeClient = 'new';
    openSettings({ focus: 'eleven' });
    const newRoot = document.getElementById('eleven-settings-host')?.shadowRoot;
    expect(newRoot?.querySelector('.frame')?.classList.contains('disabled')).toBe(true);

    const banner = newRoot?.querySelector('.banner');
    expect(banner?.textContent).toContain(UNSUPPORTED);
    const bannerLink = banner?.querySelector<HTMLAnchorElement>('a');
    expect(bannerLink?.textContent).toBe('Report a problem');
    expect(bannerLink?.target).toBe('_blank');
    expect(bannerLink?.rel).toBe('noopener noreferrer');
    expect(new URL(bannerLink?.href ?? '').searchParams.get('client')).toBe('New client');

    const newListLink = newRoot?.querySelector<HTMLAnchorElement>('.lfoot a');
    expect(new URL(newListLink?.href ?? '').searchParams.get('client')).toBe('New client');

    const newRowLink = newRoot?.querySelector<HTMLAnchorElement>('.detail .block.live a.pill');
    expect(new URL(newRowLink?.href ?? '').searchParams.get('client')).toBe('New client');

    // Searching "bug" finds the row and keeps its block live.
    const search = newRoot?.querySelector<HTMLInputElement>('.search');
    if (search) {
      search.value = 'bug';
      search.dispatchEvent(new Event('input'));
    }
    const searchLink = newRoot?.querySelector<HTMLAnchorElement>('.detail .block.live a.pill');
    expect(searchLink?.textContent).toBe('Report a problem');
    if (search) {
      search.value = '';
      search.dispatchEvent(new Event('input'));
    }
    const bannerAfterSearch = newRoot?.querySelector<HTMLAnchorElement>('.banner a');

    // Keyboard Enter on a focused link is not prevented and does not reach X's document listeners.
    const docKeydown = vi.fn();
    document.addEventListener('keydown', docKeydown);
    const enter = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
    bannerAfterSearch?.dispatchEvent(enter);
    expect(enter.defaultPrevented).toBe(false);
    expect(docKeydown).not.toHaveBeenCalled();
    document.removeEventListener('keydown', docKeydown);

    toggleSettings();
    vi.unstubAllGlobals();
  });

  it('renders the link in the popup footer, and inline in the new-client notice', async () => {
    Object.assign(chrome, {
      tabs: {
        getCurrent: vi.fn(async () => undefined),
        query: vi.fn(async () => []),
        create: vi.fn(async () => undefined),
        update: vi.fn(async () => undefined),
        sendMessage: vi.fn(async () => undefined),
        remove: vi.fn(async () => undefined),
      },
      windows: { update: vi.fn(async () => undefined) },
    });

    // Old client: link sits in the popup footer.
    await chrome.storage.sync.set({});
    await chrome.storage.local.set({ client: 'old' });
    await import('../src/ui/popup/popup.ts');
    await new Promise((r) => setTimeout(r, 0));

    const footer = document.querySelector('footer');
    const footerLink = footer?.querySelector<HTMLAnchorElement>('a');
    expect(footer?.hidden).toBe(false);
    expect(footerLink?.textContent).toBe('Report a problem');
    expect(footerLink?.target).toBe('_blank');
    expect(footerLink?.rel).toBe('noopener noreferrer');
    expect(new URL(footerLink?.href ?? '').searchParams.get('client')).toBe('Old client');
    expect(document.querySelector('.status a')).toBeNull();

    // New client (enabled): link sits with the unsupported notice, and footer hides to avoid duplication.
    vi.resetModules();
    document.body.replaceChildren();
    await chrome.storage.local.set({ client: 'new' });
    await import('../src/ui/popup/popup.ts');
    await new Promise((r) => setTimeout(r, 0));

    const status = document.querySelector('.status');
    const noticeLink = status?.querySelector<HTMLAnchorElement>('a');
    expect(status?.textContent).toContain(UNSUPPORTED);
    expect(noticeLink?.textContent).toBe('Report a problem');
    expect(new URL(noticeLink?.href ?? '').searchParams.get('client')).toBe('New client');
    expect(document.querySelector('footer')?.hidden).toBe(true);

    // Turning Eleven off on the new client replaces the notice with the off message, so the footer returns.
    const toggle = document.querySelector<HTMLInputElement>('input[role="switch"]');
    if (toggle) {
      toggle.checked = false;
      toggle.dispatchEvent(new Event('change'));
    }
    expect(document.querySelector('.status a')).toBeNull();
    const offFooter = document.querySelector('footer');
    expect(offFooter?.hidden).toBe(false);
    expect(
      new URL(offFooter?.querySelector<HTMLAnchorElement>('a')?.href ?? '').searchParams.get(
        'client',
      ),
    ).toBe('New client');
  });
});
