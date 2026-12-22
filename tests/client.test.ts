import { beforeEach, describe, expect, it } from 'vitest';
import { apply, applyCached } from '../src/core/classes.ts';
import { detectClient, loadClient, saveClient } from '../src/x/client.ts';

/** A document as the parser has it so far: <html> with these attributes, then this much markup. */
function page(attrs: Record<string, string>, head = '', body = ''): Document {
  const doc = document.implementation.createHTMLDocument('');
  for (const [name, value] of Object.entries(attrs)) doc.documentElement.setAttribute(name, value);
  const parsed = new DOMParser().parseFromString(
    `<html><head>${head}</head><body>${body}</body></html>`,
    'text/html',
  );
  doc.head.append(...parsed.head.childNodes);
  doc.body.append(...parsed.body.childNodes);
  return doc;
}

const NEW = { 'data-app-env': 'prod', 'data-app-version': 'a1b2c3', 'data-theme': 'dark' };
const X_WEB = '<script src="https://abs.twimg.com/x-web/main.abc.js"></script>';
const LANGUAGE = { 'data-app-language': 'en' };
const PRELOAD = '<link rel="modulepreload" href="https://abs.twimg.com/x-web/x-web/entry-abc.js">';
const RESPONSIVE =
  '<script src="https://abs.twimg.com/responsive-web/client-web/main.abc.js"></script>';

describe('detectClient', () => {
  it.each<[string, Document, 'old' | 'new']>([
    ['new client at document_start: only <html>', page(NEW), 'new'],
    ['new client, parsed', page(NEW, X_WEB, '<div id="root"></div>'), 'new'],
    ['old client at document_start: a bare <html>', page({}), 'old'],
    ['old client, parsed', page({ lang: 'en' }, RESPONSIVE, '<div id="react-root"></div>'), 'old'],
    // Only one of the two attributes is not enough to switch Eleven off.
    ['env without a version', page({ 'data-app-env': 'prod' }), 'old'],
    ['version without an env', page({ 'data-app-version': 'a1b2c3' }), 'old'],
    ['empty attributes', page({ 'data-app-env': '', 'data-app-version': '' }), 'old'],
    ['a theme attribute alone', page({ 'data-theme': 'dark' }), 'old'],
    // Should the old client ever carry the attributes too, its own markup still decides.
    ['the attributes, with #react-root', page(NEW, '', '<div id="react-root"></div>'), 'old'],
    ['the attributes, with a responsive-web bundle', page(NEW, RESPONSIVE), 'old'],
    ['the shell, parsed', page(LANGUAGE, PRELOAD), 'new'],
    ['an x-web bundle without any attribute', page({}, X_WEB), 'new'],
    ['the language alone', page(LANGUAGE), 'old'],
    ['the language, with the old client', page(LANGUAGE, RESPONSIVE), 'old'],
    ['an x-web preload on the old client', page(LANGUAGE, PRELOAD + RESPONSIVE), 'old'],
  ])('%s', (_name, doc, expected) => {
    expect(detectClient(doc)).toBe(expected);
  });
});

describe('the recorded client', () => {
  beforeEach(() => (chrome.storage.local as unknown as { clear(): void }).clear());

  it('is old until a page on the new client says otherwise, and old again after', async () => {
    expect(await loadClient()).toBe('old');
    await saveClient('new');
    expect(await loadClient()).toBe('new');
    await saveClient('old');
    expect(await loadClient()).toBe('old');
  });
});

describe('applyCached', () => {
  it('without a cache for this client takes every Eleven class off <html>, and nothing else', () => {
    const root = document.documentElement;
    root.className = 'x-own eleven-stale--from-elsewhere elevenish';
    apply(
      { classes: ['eleven', 'eleven-metrics'], vars: { '--eleven-layout-width': '700px' } },
      'old',
    );
    const cached = localStorage.getItem('eleven:presentation');

    applyCached('new');

    expect([...root.classList]).toEqual(['x-own', 'elevenish']);
    expect(document.getElementById('eleven-vars')).toBeNull();
    expect(localStorage.getItem('eleven:presentation')).toBe(cached);
    expect(cached).toContain('eleven-metrics');
  });
});
