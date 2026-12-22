// The way into the settings, and the settings themselves, on X's new client: the click test on
// the menu link, the view surviving React's first render, colors, and what is out of use there.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Feature } from '../src/core/feature.ts';
import type { StoredSettings } from '../src/core/settings.ts';
import { UNSUPPORTED, type XClient } from '../src/x/client.ts';

const NOT_HERE = 'Not on X’s new version yet';
const root = document.documentElement;
const tick = () => new Promise((resolve) => setTimeout(resolve));

let opened: typeof import('../src/ui/settings/view.ts') | undefined;
let client: XClient = 'new';
let dark = false;
const cleanups: (() => void)[] = [];

/** What works on the new client in these tests, whatever Eleven's features say today. */
const NEW_CLIENT: Record<string, Feature['newClient']> = {
  menu: ['eleven', 'explore'],
  bots: true,
  metrics: ['replies'],
  'reply-triage': true,
};

async function load() {
  vi.resetModules();
  vi.doMock('../src/features/index.ts', async (original) => {
    const { features } = await original<typeof import('../src/features/index.ts')>();
    return { features: features.map((f) => ({ ...f, newClient: NEW_CLIENT[f.id] })) };
  });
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
const control = (key: string) => $<HTMLInputElement>(`[data-key="${key}"]`);
const times = (text = shadow().querySelector('.detail')?.textContent ?? '') =>
  text.split(NOT_HERE).length - 1;

beforeEach(() => {
  client = 'new';
  dark = false;
  root.dataset.elevenClient = 'new';
  root.dataset.elevenRoute = 'home';
  localStorage.setItem('eleven:new-client', '1');
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  );
  // jsdom has no layout, and so no scrolling.
  Element.prototype.scrollIntoView = () => {};
  vi.stubGlobal('matchMedia', () => ({ matches: dark, addEventListener() {} }));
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

describe('the Eleven link in the menu', () => {
  const box = (el: Element, top: number, height: number, left = 0, width = 256) => {
    el.getBoundingClientRect = () => new DOMRect(left, top, width, height);
  };

  /** A 256px menu with 12px of padding: two items of 48px, one X left out, scrolled by `by`. */
  async function menu(by = 0) {
    document.body.innerHTML = `
      <div data-app-frame-nav><nav aria-label="Primary" style="padding: 12px">
        <a href="/home"><span data-label="Home">Home</span></a>
        <button aria-haspopup="menu">More</button>
        <a href="/i/calls" style="display: none"></a>
      </nav></div>`;
    const nav = document.querySelector('nav') as HTMLElement;
    const [home, more, calls] = [...nav.children] as [Element, Element, Element];
    box(nav, 0, 200);
    box(home, 12 - by, 48, 12, 232);
    box(more, 60 - by, 48, 12, 232);
    box(calls, 0, 0, 0, 0);
    const toggle = vi.fn();
    const { startMenuLink } = await import('../src/content/nav.ts');
    startMenuLink(toggle);
    const send = (type: string, target: Element, clientX: number, clientY: number) =>
      target.dispatchEvent(new MouseEvent(type, { bubbles: true, clientX, clientY }));
    /** Whether a click there is taken as one on the link. */
    const click = (x: number, y: number, target: Element = nav) => {
      toggle.mockClear();
      send('click', target, x, y);
      return toggle.mock.calls.length === 1;
    };
    return { nav, home, more, click, send };
  }

  it('takes clicks on its own row and nothing else of the menu', async () => {
    const { more, click } = await menu();
    expect(click(40, 109)).toBe(true);
    expect(click(240, 155)).toBe(true);
    expect(click(5, 130), 'left padding').toBe(false);
    expect(click(250, 130), 'right padding').toBe(false);
    expect(click(40, 5), 'top padding').toBe(false);
    expect(click(40, 156), 'below the link').toBe(false);
    expect(click(40, 80), 'between items').toBe(false);
    expect(click(40, 130, more), 'an item of X’s').toBe(false);
  });

  it('works while More is open, with X’s invisible focus guards after the items', async () => {
    const { nav, click } = await menu();
    const guard = nav.appendChild(document.createElement('span'));
    box(guard, 0, 1, 0, 1);
    expect(click(40, 130)).toBe(true);
    expect(click(40, 20)).toBe(false);
  });

  it('moves with the scrolled menu', async () => {
    const { click } = await menu(30);
    expect(click(40, 80)).toBe(true);
    expect(click(40, 130)).toBe(false);
  });

  it('is not there with the switch off, or when hidden', async () => {
    const { click } = await menu();
    root.classList.add('eleven-menu--eleven');
    expect(click(40, 130)).toBe(false);
    root.classList.remove('eleven-menu--eleven');
    delete root.dataset.elevenRoute;
    expect(click(40, 130)).toBe(false);
  });

  it('lights up when the pointer comes in from the menu’s own padding, and only on its row', async () => {
    const { nav, send } = await menu();
    send('mouseover', nav, 5, 130);
    expect(nav.dataset.elevenHover).toBeUndefined();
    send('mousemove', nav, 40, 130);
    expect(nav.dataset.elevenHover).toBe('');
    send('mousemove', nav, 40, 170);
    expect(nav.dataset.elevenHover).toBeUndefined();
  });

  it('can be hidden there with menu.eleven while column width stays default', async () => {
    vi.doUnmock('../src/features/index.ts');
    vi.resetModules();
    const { features } = await import('../src/features/index.ts');
    const { settingsOn } = await import('../src/core/feature.ts');
    const { resolve } = await import('../src/core/settings.ts');
    const { present } = await import('../src/core/classes.ts');
    const classes = (opts: Record<string, boolean>) =>
      present(
        settingsOn(resolve({ features: { menu: { opts } } }, features), features, 'new'),
        features,
      ).classes.filter((name) => name.startsWith('eleven-menu'));
    expect(classes({})).not.toContain('eleven-menu--eleven');
    expect(classes({ eleven: true })).toContain('eleven-menu--eleven');
    expect(classes({ eleven: true })).toContain('eleven-menu--column-default');
  });
});

describe('the view on X’s new client', () => {
  /** React's first render: every attribute off <html>, every node out of <body>. */
  function firstRender() {
    for (const { name } of [...root.attributes]) root.removeAttribute(name);
    document.body.replaceChildren(document.createElement('main'));
  }

  it('comes back once, as it was, after React’s first render', async () => {
    const { view } = await load();
    view.openSettings({ focus: 'filters' });
    const [own] = hosts();
    const search = $<HTMLInputElement>('.search');
    if (!search) throw new Error('no search box');
    search.focus();
    search.value = 'bot';
    search.dispatchEvent(new Event('input'));
    const results = $('.detail');

    firstRender();
    await tick();

    expect([...hosts()]).toEqual([own]);
    expect(root.dataset.elevenSettings).toBe('');
    expect($<HTMLInputElement>('.search')?.value).toBe('bot');
    expect($('.detail')).toBe(results);
    expect($('.detail h2')?.textContent).toBe('Search');
    expect(shadow().activeElement).toBe(search);

    view.toggleSettings();
    await tick();
    expect(hosts()).toHaveLength(0);
    expect(root.dataset.elevenSettings).toBeUndefined();
  });

  it('comes back when it is <body> itself that is replaced', async () => {
    const { view } = await load();
    const body = document.body;
    view.openSettings();
    body.replaceWith(document.createElement('body'));
    await tick();
    expect(document.body.contains(hosts()[0] ?? null)).toBe(true);
    firstRender();
    await tick();
    expect(hosts()).toHaveLength(1);
    view.toggleSettings();
    document.body.replaceWith(body);
  });

  it('stays closed when the reader closed it, before the render or right after', async () => {
    const { view } = await load();
    view.openSettings();
    view.toggleSettings();
    firstRender();
    await tick();
    expect(hosts()).toHaveLength(0);

    view.openSettings();
    firstRender();
    // Thrown out, not back yet: it still counts as open, so this closes it.
    view.toggleSettings();
    await tick();
    expect(hosts()).toHaveLength(0);
    expect(root.dataset.elevenSettings).toBeUndefined();
  });

  it('gives up on a page that keeps throwing it out, and is closed then', async () => {
    const { view } = await load();
    view.openSettings();
    let thrown = 0;
    const rival = new MutationObserver(() => {
      if (!hosts()[0]) return;
      thrown++;
      hosts()[0]?.remove();
    });
    rival.observe(document.body, { childList: true });
    hosts()[0]?.remove();
    await tick();
    rival.disconnect();
    expect(thrown).toBe(5);
    expect(root.dataset.elevenSettings).toBeUndefined();
    view.toggleSettings();
    expect(hosts()).toHaveLength(1);
    view.toggleSettings();
  });

  it('is not put back on the old client', async () => {
    client = 'old';
    delete root.dataset.elevenClient;
    const { view } = await load();
    view.openSettings();
    hosts()[0]?.remove();
    await tick();
    expect(hosts()).toHaveLength(0);
    view.toggleSettings();
    expect(hosts()).toHaveLength(1);
    view.toggleSettings();
  });

  it('starts at the right edge of the menu’s column', async () => {
    const column = document.createElement('div');
    column.setAttribute('data-app-frame-nav', '');
    column.getBoundingClientRect = () => new DOMRect(0, 0, 256, 900);
    document.body.append(column);
    const { view } = await load();
    view.openSettings();
    expect($('.frame')?.style.left).toBe('256px');
    column.getBoundingClientRect = () => new DOMRect(0, 0, 72, 900);
    window.dispatchEvent(new Event('resize'));
    expect($('.frame')?.style.left).toBe('72px');
    view.toggleSettings();
  });

  it('closes for what leads elsewhere in the menu, and not for the rest of it', async () => {
    document.body.innerHTML = `
      <div data-app-frame-nav>
        <nav aria-label="Primary"><a href="#home"><b>Home</b></a><button aria-haspopup="menu">More</button></nav>
        <button id="sidebar-compose-post">Post</button>
      </div>`;
    const { view } = await load();
    const click = (selector: string) =>
      document
        .querySelector(selector)
        ?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    view.openSettings();
    click('nav');
    expect(hosts()).toHaveLength(1);
    for (const selector of ['a b', 'nav button', '#sidebar-compose-post']) {
      if (!hosts().length) view.openSettings();
      click(selector);
      expect(hosts(), selector).toHaveLength(0);
    }
  });

  it('follows X’s theme while it is open', async () => {
    root.dataset.theme = 'light';
    const { view } = await load();
    view.openSettings();
    const scheme = () => $('.frame')?.style.getPropertyValue('color-scheme');
    expect(scheme()).toBe('light');
    root.dataset.theme = 'dark';
    await tick();
    expect(scheme()).toBe('dark');
    expect($('.frame')?.style.getPropertyValue('--bg')).toBe('var(--x-bg-primary, #000)');
    view.toggleSettings();
  });
});

describe('theme()', () => {
  it('goes by data-theme on the new client, and by the device without one', async () => {
    const { theme } = await import('../src/ui/theme.ts');
    // What the old client is read by says nothing here.
    document.body.style.backgroundColor = 'rgb(255, 255, 255)';
    root.dataset.theme = 'dark';
    expect(theme()['color-scheme']).toBe('dark');
    delete root.dataset.theme;
    expect(theme()['color-scheme']).toBe('light');
    dark = true;
    expect(theme()['color-scheme']).toBe('dark');
    root.dataset.theme = 'light';
    expect(theme()['color-scheme']).toBe('light');
    delete root.dataset.elevenClient;
    root.dataset.theme = 'dark';
    expect(theme()).toMatchObject({ 'color-scheme': 'light', '--bg': '#fff' });
    expect(theme()).not.toHaveProperty('--fg');
    document.body.removeAttribute('style');
  });
});

describe('what does not work on the new client', () => {
  /** As set on the old client: things that work on the new one, and things that don't. */
  const stored: StoredSettings = {
    features: {
      menu: { opts: { explore: false, chat: true, money: false, column: 'icons' } },
      metrics: { opts: { replies: 'hide', likes: 'hide' } },
      bots: { on: false },
      timestamps: { on: true },
      grok: { opts: { posts: false } },
    },
  };

  async function open(focus: string) {
    const { engine, view } = await load();
    engine.updateSettings(() => structuredClone(stored));
    view.openSettings({ focus });
    return { engine, view, saved: () => engine.getStored().features ?? {} };
  }

  it('is at rest and disabled, row by row, among settings that work', async () => {
    const { view } = await open('menu');
    expect($('.frame')?.classList.contains('disabled')).toBe(false);
    expect($('.banner')).toBeNull();

    expect(control('menu.explore')?.disabled).toBe(false);
    // Hidden on the old client, shown here: nothing is hidden on this page.
    const chat = control('menu.chat');
    expect(chat?.disabled).toBe(true);
    expect(chat?.getAttribute('aria-pressed')).toBe('false');
    expect(chat?.closest('.row')?.classList.contains('na')).toBe(true);
    expect(chat?.closest('.row')?.textContent).toContain(NOT_HERE);
    expect(control('menu.explore')?.closest('.row')?.textContent).not.toContain(NOT_HERE);
    const width = control('menu.column|default');
    expect(width?.getAttribute('aria-checked')).toBe('true');
    expect(width?.disabled).toBe(true);
    view.toggleSettings();
  });

  it('is said once for a block, and once for a page', async () => {
    const { view } = await open('menu');
    const blocks = [...shadow().querySelectorAll('.block')];
    const sidebar = blocks.find((b) => b.querySelector('[data-key="layout.sidebar"]'));
    expect(times(sidebar?.textContent ?? '')).toBe(1);
    expect(sidebar?.querySelector('.bhead')?.textContent).toContain(NOT_HERE);

    view.openSettings({ focus: 'reading' });
    expect(times()).toBe(1);
    expect($('.dhead')?.textContent).toContain(NOT_HERE);
    const controls = shadow().querySelectorAll<HTMLInputElement>(
      '.detail .row :is(input, select, button:not(.q))',
    );
    expect(controls.length).toBeGreaterThan(5);
    for (const el of controls) expect(el.disabled, el.dataset.key).toBe(true);
    expect(control('timestamps')?.checked).toBe(false);
    expect(control('page|reading')?.textContent).toContain(NOT_HERE);
    expect(control('page|filters')?.textContent).not.toContain(NOT_HERE);
    expect(control('page|eleven')?.textContent).not.toContain(NOT_HERE);
    view.toggleSettings();
  });

  it('is said under a table’s lines, and its first line leaves them out', async () => {
    const { view, saved } = await open('metrics');
    expect(control('metrics.replies|show')?.disabled).toBe(false);
    expect(control('metrics.likes|show')?.disabled).toBe(true);
    expect(control('metrics.likes|show')?.checked).toBe(true);
    // Of the counts that work here all are hidden.
    expect(control('metrics-all|hide')?.checked).toBe(true);
    control('metrics-all|hover')?.click();
    expect(saved().metrics).toEqual({ opts: { replies: 'hover', likes: 'hide' } });
    view.toggleSettings();
  });

  it('is left alone by "Show all"', async () => {
    const { view, saved } = await open('menu');
    expect(control('bulk|Left menu')).toBeNull();
    control('menu.explore')?.click();
    control('bulk|Left menu')?.click();
    expect(saved().menu).toEqual(stored.features?.menu);
    expect(control('bulk|Right sidebar')).toBeNull();
    view.toggleSettings();
  });

  it('is left alone by "Reset this page", which doesn’t count it', async () => {
    const { view, saved } = await open('menu');
    expect(control('reset-page')?.textContent).toBe('Reset this page (1 changed)');
    control('reset-page')?.click();
    expect(saved().menu).toEqual({ opts: { chat: true, money: false, column: 'icons' } });
    expect($('.foot')?.textContent).toBe('');
    view.toggleSettings();
  });

  it('goes with everything else in "Reset everything"', async () => {
    const { view, saved } = await open('eleven');
    const { getPeople, updatePeople } = await import('../src/core/people.ts');
    updatePeople(() => ({ '1': { handle: 'someone', reposts: 'hide' } }));
    control('reset')?.click();
    control('reset')?.click();
    expect(saved() ?? {}).toEqual({});
    expect(getPeople()).toEqual({});
    view.toggleSettings();
  });

  it('is imported in full', async () => {
    const { view, saved } = await open('eleven');
    const file = $<HTMLInputElement>('input[type="file"]');
    const features = { timestamps: { on: true }, menu: { opts: { chat: true } }, bots: {} };
    const text = JSON.stringify({ app: 'eleven', settings: { features } });
    Object.defineProperty(file, 'files', { value: [{ text: async () => text }] });
    file?.dispatchEvent(new Event('change'));
    await tick();
    expect(saved()).toEqual({ timestamps: { on: true }, menu: { opts: { chat: true } } });
    view.toggleSettings();
  });

  it('is found by search, disabled there too', async () => {
    const { view } = await open('menu');
    const search = $<HTMLInputElement>('.search');
    if (search) search.value = 'timestamps';
    search?.dispatchEvent(new Event('input'));
    expect(control('timestamps')?.disabled).toBe(true);
    expect(times()).toBe(1);
    view.toggleSettings();
  });

  it.each([
    ['the old client', 'old', true],
    ['the new client with the switch off', 'new', false],
  ] as const)('is nothing on %s', async (_name, which, on) => {
    client = which;
    if (!on) localStorage.removeItem('eleven:new-client');
    const { view, saved } = await open('menu');
    expect(times($('.frame')?.textContent ?? '')).toBe(0);
    expect($('.na')).toBeNull();
    expect(control('menu.chat')?.getAttribute('aria-pressed')).toBe('true');
    expect(control('menu.chat')?.disabled).toBe(false);
    expect($('.banner')?.textContent ?? '').toBe(
      which === 'new' ? `${UNSUPPORTED} Your settings are kept. Report a problem` : '',
    );
    expect(control('reset-page')?.textContent).toBe('Reset this page (4 changed)');
    view.openSettings({ focus: 'eleven' });
    control('reset')?.click();
    control('reset')?.click();
    expect(saved()).toEqual({});
    view.toggleSettings();
  });
});

describe('whether Eleven sat the last page out, for the popup', () => {
  it('follows the switch, and is what the client says when nothing was recorded', async () => {
    const { loadSatOut, saveClient } = await import('../src/x/client.ts');
    await chrome.storage.local.set({ client: 'new' });
    expect(await loadSatOut()).toBe(true);
    await saveClient('new');
    expect(await loadSatOut()).toBe(false);
    localStorage.removeItem('eleven:new-client');
    await saveClient('new');
    expect(await loadSatOut()).toBe(true);
    await saveClient('old');
    expect(await loadSatOut()).toBe(false);
  });
});
