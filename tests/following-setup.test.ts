// One-press setup at the top of the Home feed settings page: sets Following open, Recent order
// and Catch-up, reflects live changes, stays quiet on X's new client, and leaves the welcome
// banner alone.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Feature } from '../src/core/feature.ts';
import type { StoredSettings } from '../src/core/settings.ts';
import type { XClient } from '../src/x/client.ts';

const NOT_HERE = 'Not on X’s new version yet';
const root = document.documentElement;

let opened: typeof import('../src/ui/settings/view.ts') | undefined;
let client: XClient = 'old';
let newClientOverrides: Record<string, Feature['newClient']> | undefined;
const cleanups: (() => void)[] = [];

async function load() {
  vi.resetModules();
  if (newClientOverrides) {
    const overrides = newClientOverrides;
    vi.doMock('../src/features/index.ts', async (original) => {
      const { features } = await original<typeof import('../src/features/index.ts')>();
      return {
        features: features.map((f) =>
          f.id in overrides ? { ...f, newClient: overrides[f.id] } : f,
        ),
      };
    });
  }
  vi.doMock('../src/content/engine.ts', async (original) => ({
    ...(await original<typeof import('../src/content/engine.ts')>()),
    getClient: () => client,
  }));
  const engine = await import('../src/content/engine.ts');
  const view = await import('../src/ui/settings/view.ts');
  opened = view;
  return { engine, view };
}

const hosts = () => document.querySelectorAll('#eleven-settings-host');
const shadow = () => {
  const found = hosts()[0]?.shadowRoot;
  if (!found) throw new Error('the settings are not open');
  return found;
};
const $ = <T extends HTMLElement = HTMLElement>(selector: string) =>
  shadow().querySelector<T>(selector);
const control = <T extends HTMLElement = HTMLInputElement>(key: string) =>
  $<T>(`[data-key="${key}"]`);
const setupButton = () => $<HTMLButtonElement>('button[data-key="following-setup"]');
const firstBlock = () => {
  const block = $('.detail .block');
  if (!block) throw new Error('no first block');
  return block;
};
const notHereCount = (text = $('.detail')?.textContent ?? '') => text.split(NOT_HERE).length - 1;

beforeEach(() => {
  client = 'old';
  newClientOverrides = undefined;
  root.dataset.elevenRoute = 'home';
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  );
  Element.prototype.scrollIntoView = () => {};
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {} }));
  for (const target of [document, window]) {
    const add = target.addEventListener;
    const spy = vi.spyOn(target, 'addEventListener').mockImplementation(((
      ...args: Parameters<typeof add>
    ) => {
      add.apply(target, args);
      cleanups.push(() => target.removeEventListener(args[0], args[1], args[2]));
    }) as typeof add);
    cleanups.push(() => spy.mockRestore());
  }
});

afterEach(() => {
  if (hosts().length) opened?.toggleSettings();
  for (const cleanup of cleanups.splice(0)) cleanup();
  vi.unstubAllGlobals();
  vi.doUnmock('../src/features/index.ts');
  vi.doUnmock('../src/content/engine.ts');
  document.body.replaceChildren();
  for (const { name } of [...root.attributes]) root.removeAttribute(name);
  localStorage.clear();
  (chrome.storage.local as unknown as { clear(): void }).clear();
});

async function openHome(stored: StoredSettings = {}) {
  const { engine, view } = await load();
  if (Object.keys(stored).length) engine.updateSettings(() => structuredClone(stored));
  view.openSettings({ focus: 'home' });
  return { engine, view };
}

describe('Catch up with people you follow setup block', () => {
  it('opens the Home feed page with a title, explanation, and one button', async () => {
    await openHome();
    const block = firstBlock();
    expect(block.querySelector('.lbl')?.textContent).toBe('Catch up with people you follow');
    expect(block.querySelector('.desc')?.textContent).toContain('For you stays one click away');
    const buttons = block.querySelectorAll('button');
    expect(buttons).toHaveLength(1);
    const button = buttons[0];
    expect(button?.dataset.key).toBe('following-setup');
    expect(button?.textContent).toBe('Set up');
    expect(button?.getAttribute('aria-label')).toBe('Set up: Catch up with people you follow');
    const describedBy = button?.getAttribute('aria-describedby') ?? '';
    expect(describedBy).not.toBe('');
    expect(shadow().getElementById(describedBy)?.textContent).toBe(
      block.querySelector('.desc')?.textContent,
    );
    expect(button?.disabled).toBe(false);
    expect($('.pending')).toBeNull();
  });

  it('sets Following open, Recent order and Catch-up on in one press, updates the rows, and shows Reload X now', async () => {
    const { engine } = await openHome();

    control<HTMLButtonElement>('following-setup')?.click();

    // Nothing new is stored: only the three underlying settings.
    expect(engine.getStored()).toEqual({
      features: {
        following: { opts: { open: true, sort: 'recent' } },
        'catch-up': { on: true },
      },
    });
    expect(engine.getSettings().features['catch-up']?.options.stop).toBe(true);
    expect(engine.getSettings().features.following?.options.hideForYou).toBe(false);

    // The rows below update immediately as the reader watches.
    expect(control<HTMLInputElement>('following.open')?.checked).toBe(true);
    expect(control('following.sort|recent')?.getAttribute('aria-checked')).toBe('true');
    expect(control<HTMLInputElement>('following.hideForYou')?.checked).toBe(false);
    expect(control<HTMLInputElement>('catch-up')?.checked).toBe(true);
    expect(control<HTMLInputElement>('catch-up.stop')?.checked).toBe(true);
    expect(control('catch-up.stop')?.closest('.row')?.classList.contains('dim')).toBe(false);

    // The block itself says so and shows no button.
    const block = firstBlock();
    expect(block.querySelector('button')).toBeNull();
    expect(block.querySelector('.muted')?.textContent).toBe('All set');

    // The Home feed status and Reload X now bar both reflect the change.
    expect(control('page|home')?.textContent).toContain(
      'Following first · Recent order · Catch-up on',
    );
    expect($('.pending')).not.toBeNull();
    expect(control('reload')?.textContent).toBe('Reload X now');
  });

  it('says so with no button when all three are already set, and brings the button back if any one changes', async () => {
    await openHome({
      features: {
        following: { opts: { open: true, sort: 'recent' } },
        'catch-up': { on: true },
      },
    });

    expect(firstBlock().querySelector('button')).toBeNull();
    expect(firstBlock().querySelector('.muted')?.textContent).toBe('All set');
    expect($('.pending')).toBeNull();

    // Turning off Catch-up brings the button back.
    control<HTMLInputElement>('catch-up')?.click();
    expect(setupButton()).not.toBeNull();

    // Turning Catch-up back on removes the button again.
    control<HTMLInputElement>('catch-up')?.click();
    expect(firstBlock().querySelector('button')).toBeNull();

    // Switching Following order back to Popular brings the button back.
    control<HTMLButtonElement>('following.sort|popular')?.click();
    expect(setupButton()).not.toBeNull();

    // Switching back to Recent removes the button again.
    control<HTMLButtonElement>('following.sort|recent')?.click();
    expect(firstBlock().querySelector('button')).toBeNull();

    // Turning off Open Home on Following brings the button back.
    control<HTMLInputElement>('following.open')?.click();
    expect(setupButton()).not.toBeNull();
  });

  it('keeps keyboard focus inside the settings after pressing Set up so keystrokes never reach X', async () => {
    await openHome();
    const button = setupButton();
    if (!button) throw new Error('no Set up button');
    button.focus();
    expect(shadow().activeElement).toBe(button);

    button.click();

    const active = shadow().activeElement as HTMLElement | null;
    expect(active).not.toBeNull();
    expect(active?.tagName).toBe('SPAN');
    expect(active?.dataset.key).toBe('following-setup');
    expect(active?.getAttribute('role')).toBe('status');
    expect(active?.getAttribute('aria-label')).toBe('Catch up with people you follow: all set');
    expect(active?.tabIndex).toBe(-1);
    expect(active?.textContent).toBe('All set');

    const docKeydown = vi.fn();
    document.addEventListener('keydown', docKeydown);
    active?.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'n', bubbles: true, composed: true }),
    );
    expect(docKeydown).not.toHaveBeenCalled();
    document.removeEventListener('keydown', docKeydown);
  });

  it('drops the For you promise when the reader has hidden the For you tab, without changing that preference', async () => {
    const { engine } = await openHome({
      features: { following: { opts: { hideForYou: true } } },
    });

    const desc = () => firstBlock().querySelector('.desc')?.textContent ?? '';
    expect(desc()).toBe('Opens Home on Following, newest first, and marks where you left off.');
    expect(desc()).not.toContain('For you');

    setupButton()?.click();
    expect(engine.getSettings().features.following?.options.hideForYou).toBe(true);
    expect(desc()).not.toContain('For you');

    // Showing the For you tab again brings the sentence back.
    control<HTMLInputElement>('following.hideForYou')?.click();
    expect(desc()).toContain('For you stays one click away.');
  });

  it('brings the button back when the page is reset', async () => {
    await openHome();
    setupButton()?.click();
    expect(firstBlock().querySelector('button')).toBeNull();
    expect(control('reset-page')?.textContent).toBe('Reset this page (3 changed)');

    control<HTMLButtonElement>('reset-page')?.click();
    expect(setupButton()).not.toBeNull();
  });

  it('preserves other settings and skips Reload X now when Following order was already Recent', async () => {
    const { engine } = await openHome({
      features: {
        following: { opts: { sort: 'recent' } },
        'catch-up': { opts: { stop: false } },
        bots: { on: false },
      },
    });

    control<HTMLButtonElement>('following-setup')?.click();

    expect(engine.getStored()).toEqual({
      features: {
        following: { opts: { open: true, sort: 'recent' } },
        'catch-up': { on: true, opts: { stop: false } },
        bots: { on: false },
      },
    });
    expect($('.pending')).toBeNull();
  });

  it('is drawn at rest and disabled on X’s new client, with "Not on X’s new version yet" said once when nothing on the page works', async () => {
    client = 'new';
    root.dataset.elevenClient = 'new';
    newClientOverrides = { following: undefined, 'catch-up': undefined };
    // Even with all three set on the old client, it is drawn at rest on the new one.
    await openHome({
      features: {
        following: { opts: { open: true, sort: 'recent' } },
        'catch-up': { on: true },
      },
    });

    const block = firstBlock();
    const row = block.querySelector('.row');
    const button = control<HTMLButtonElement>('following-setup');
    expect(row?.classList.contains('na')).toBe(true);
    expect(button?.disabled).toBe(true);
    expect(notHereCount()).toBe(1);
    expect($('.dhead')?.textContent).toContain(NOT_HERE);
    expect(control('page|home')?.textContent).toContain(NOT_HERE);
  });

  it('stays disabled on X’s new client while Following works and Catch-up does not', async () => {
    client = 'new';
    root.dataset.elevenClient = 'new';
    newClientOverrides = { 'catch-up': undefined };
    await openHome({
      features: {
        following: { opts: { open: true, sort: 'recent' } },
        'catch-up': { on: true },
      },
    });

    const block = firstBlock();
    const button = control<HTMLButtonElement>('following-setup');
    expect(block.querySelector('.row')?.classList.contains('na')).toBe(true);
    expect(button?.disabled).toBe(true);
    expect(notHereCount(block.textContent ?? '')).toBe(1);
    expect($('.dhead')?.textContent).not.toContain(NOT_HERE);
    expect(control('page|home')?.textContent).not.toContain(NOT_HERE);
    expect(control('page|home')?.textContent).toContain('Following first · Recent order');
    expect(control('page|home')?.textContent).not.toContain('Catch-up on');

    // Following's three controls themselves work on the new client.
    expect(control<HTMLInputElement>('following.open')?.disabled).toBe(false);
    expect(control<HTMLInputElement>('following.open')?.checked).toBe(true);
    expect(control<HTMLButtonElement>('following.sort|recent')?.disabled).toBe(false);
    expect(control('following.sort|recent')?.getAttribute('aria-checked')).toBe('true');
    expect(control<HTMLInputElement>('following.hideForYou')?.disabled).toBe(false);
    expect(control<HTMLInputElement>('catch-up')?.disabled).toBe(true);
  });

  it('says "Not on X’s new version yet" on the row when another Home feature works on the new client', async () => {
    client = 'new';
    root.dataset.elevenClient = 'new';
    newClientOverrides = { following: undefined, 'catch-up': undefined, why: true };
    await openHome();

    const block = firstBlock();
    const button = control<HTMLButtonElement>('following-setup');
    expect(block.querySelector('.row')?.classList.contains('na')).toBe(true);
    expect(button?.disabled).toBe(true);
    expect(notHereCount(block.textContent ?? '')).toBe(1);
    expect($('.dhead')?.textContent).not.toContain(NOT_HERE);
  });

  it('stays disabled on the new client when only some of the three settings work there', async () => {
    client = 'new';
    root.dataset.elevenClient = 'new';
    newClientOverrides = { following: ['open', 'sort'], 'catch-up': undefined };
    await openHome({
      features: {
        following: { opts: { open: true, sort: 'recent' } },
        'catch-up': { on: true },
      },
    });

    const block = firstBlock();
    expect(block.querySelector('.row')?.classList.contains('na')).toBe(true);
    expect(control<HTMLButtonElement>('following-setup')?.disabled).toBe(true);
  });

  it('works on the new client now that Following and Catch-up run there, while Catch-up stop stays disabled', async () => {
    client = 'new';
    root.dataset.elevenClient = 'new';
    await openHome();

    const button = control<HTMLButtonElement>('following-setup');
    expect(button?.disabled).toBe(false);
    expect(control<HTMLInputElement>('catch-up')?.disabled).toBe(false);
    expect(control<HTMLInputElement>('catch-up.dimSeen')?.disabled).toBe(false);
    expect(control<HTMLInputElement>('catch-up.stop')?.disabled).toBe(true);
    expect(control<HTMLInputElement>('catch-up.stop')?.checked).toBe(false);
    expect(control('catch-up.stop')?.closest('.row')?.textContent).toContain(NOT_HERE);

    button?.click();
    expect(firstBlock().querySelector('button')).toBeNull();
    expect(firstBlock().querySelector('.muted')?.textContent).toBe('All set');
    expect(control<HTMLInputElement>('catch-up')?.checked).toBe(true);
    expect(control<HTMLInputElement>('catch-up.stop')?.disabled).toBe(true);
    expect(control<HTMLInputElement>('catch-up.stop')?.checked).toBe(false);
    expect(control('page|home')?.textContent).toContain(
      'Following first · Recent order · Catch-up on',
    );
    expect($('.pending')).not.toBeNull();
  });

  it('is found by search and leaves the welcome banner untouched', async () => {
    const { view } = await load();
    view.openSettings({ welcome: true });
    expect($('.banner.welcome')?.textContent).toContain('Welcome to Eleven');

    const search = $<HTMLInputElement>('.search');
    if (search) search.value = 'newest first';
    search?.dispatchEvent(new Event('input'));
    expect(control('following-setup')).not.toBeNull();
  });
});
