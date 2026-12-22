// The page script and the content script on each kind of page X serves, parsed step by step, with
// the new client's debug switch off and on. Made-up features stand in for Eleven's own.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PageConfig } from '../src/core/bridge.ts';
import { defineFeature, type Feature, settingsOn, stateOn } from '../src/core/feature.ts';
import { resolve } from '../src/core/settings.ts';

const running = new Map<string, Record<string, unknown>>();
const run = (id: string) => (ctx: { options: object }) => {
  running.set(id, { ...ctx.options });
  return () => void running.delete(id);
};

const options = {
  mark: { type: 'toggle', default: true, label: '' },
  look: {
    type: 'choice',
    default: 'small',
    neutral: 'asis',
    label: '',
    choices: [
      { value: 'asis', label: '' },
      { value: 'small', label: '' },
    ],
  },
} as const;

const features: Feature[] = [
  defineFeature({
    id: 'old-only',
    name: '',
    description: '',
    default: true,
    options,
    page: () => ({ followingRecent: true, pace: ['timeline'] }),
    run: run('old-only'),
  }) as Feature,
  defineFeature({
    id: 'both',
    name: '',
    description: '',
    default: true,
    newClient: true,
    options: {
      width: { type: 'range', default: 7, min: 1, max: 9, step: 1, unit: 'px', label: '' },
    },
    page: () => ({ pace: ['replies'] }),
    run: run('both'),
  }) as Feature,
  defineFeature({
    id: 'partly',
    name: '',
    description: '',
    default: true,
    newClient: ['mark'],
    options,
    page: (o) => ({ expandPosts: o.look === 'small' ? 3 : 0 }),
    run: run('partly'),
  }) as Feature,
];

const OLD_CLASSES = [
  'eleven',
  'eleven-old-only',
  'eleven-old-only--mark',
  'eleven-old-only--look-small',
  'eleven-both',
  'eleven-partly',
  'eleven-partly--mark',
  'eleven-partly--look-small',
];
const NEW_CLASSES = [
  'eleven',
  'eleven-both',
  'eleven-partly',
  'eleven-partly--mark',
  'eleven-partly--look-asis',
];

const installHooks = vi.fn();
const root = document.documentElement;
const cleanups: (() => void)[] = [];
let configs: PageConfig[] = [];
let readyState: DocumentReadyState = 'complete';

const tick = () => new Promise((resolve) => setTimeout(resolve));
const elevenClasses = () => [...root.classList].filter((c) => c.startsWith('eleven'));

interface Page {
  attrs: Record<string, string>;
  head: string;
  body: string;
}
const X_WEB = '<link rel="modulepreload" href="https://abs.twimg.com/x-web/x-web/entry-abc.js">';
const OLD: Page = {
  attrs: { lang: 'en' },
  head: '',
  body: '<div id="react-root"></div><script src="https://abs.twimg.com/responsive-web/client-web/main.a.js"></script>',
};
const APP = { 'data-app-env': 'prod', 'data-app-version': 'a1b2c3', 'data-app-language': 'en' };
const SERVER_RENDERED: Page = { attrs: APP, head: X_WEB, body: '<main></main>' };
const SHELL: Page = { attrs: { 'data-app-language': 'en' }, head: X_WEB, body: '<div></div>' };
const OLD_WITH_LANGUAGE: Page = { ...OLD, attrs: { 'data-app-language': 'en' } };
const OLD_WITH_ALL: Page = { ...OLD, attrs: APP };

function clearPage() {
  for (const { name } of [...root.attributes]) root.removeAttribute(name);
  document.head.replaceChildren();
  document.body.replaceChildren();
  document.getElementById('eleven-vars')?.remove();
}

/** Leaves the page: its scripts' listeners and observers go with it. */
function leave() {
  for (const cleanup of cleanups.splice(0)) cleanup();
  running.clear();
  configs = [];
  installHooks.mockClear();
}

/** document_start: <html> is there with its attributes and both scripts run. */
async function open(page: Page) {
  leave();
  clearPage();
  for (const [name, value] of Object.entries(page.attrs)) root.setAttribute(name, value);
  readyState = 'loading';

  for (const target of [document, window]) {
    const add = target.addEventListener;
    const spy = vi.spyOn(target, 'addEventListener').mockImplementation(((
      ...args: Parameters<typeof add>
    ) => {
      add.apply(target, args);
      cleanups.push(() => target.removeEventListener(args[0], args[1]));
    }) as typeof add);
    cleanups.push(() => spy.mockRestore());
  }
  const Real = globalThis.MutationObserver;
  vi.stubGlobal(
    'MutationObserver',
    class extends Real {
      constructor(callback: MutationCallback) {
        super(callback);
        cleanups.push(() => this.disconnect());
      }
    },
  );
  cleanups.push(() => vi.unstubAllGlobals());

  document.addEventListener('eleven:config', (event) =>
    configs.push(JSON.parse((event as CustomEvent<string>).detail)),
  );

  vi.resetModules();
  vi.doMock('../src/features/index.ts', () => ({ features }));
  vi.doMock('../src/page/hooks.ts', () => ({ installHooks }));
  await import('../src/page/index.ts');
  const engine = await import('../src/content/engine.ts');
  const booted = engine.boot();

  const parse = async (where: 'head' | 'body') => {
    const parsed = new DOMParser().parseFromString(page[where], 'text/html');
    document[where].append(...parsed.head.childNodes, ...parsed.body.childNodes);
    await tick();
  };
  return {
    engine,
    booted,
    head: () => parse('head'),
    body: () => parse('body'),
    async parsed() {
      readyState = 'interactive';
      document.dispatchEvent(new Event('DOMContentLoaded'));
      await booted;
      await tick();
    },
  };
}

async function load(page: Page) {
  const steps = await open(page);
  await steps.head();
  await steps.body();
  await steps.parsed();
  return steps;
}

/** React's first render on the new client: every attribute off <html>, its own put on. */
function firstRender() {
  for (const { name } of [...root.attributes]) root.removeAttribute(name);
  for (const [name, value] of Object.entries(APP)) root.setAttribute(name, value);
  root.className = 'x-own';
}

const switchOn = () => localStorage.setItem('eleven:new-client', '1');

beforeEach(() => {
  localStorage.clear();
  (chrome.storage.local as unknown as { clear(): void }).clear();
  Object.defineProperty(document, 'readyState', { configurable: true, get: () => readyState });
});

afterEach(() => {
  leave();
  clearPage();
  // biome-ignore lint/suspicious/noExplicitAny: back to jsdom's own, on the prototype
  delete (document as any).readyState;
});

describe.each([
  ['an old page', OLD],
  ['an old page with the new client’s language attribute', OLD_WITH_LANGUAGE],
  ['an old page with all of the new client’s attributes', OLD_WITH_ALL],
])('%s', (_name, page) => {
  it.each([false, true])('runs everything (switch on: %s)', async (on) => {
    if (on) switchOn();
    const { engine } = await load(page);

    expect(engine.getClient()).toBe('old');
    expect(elevenClasses().sort()).toEqual([...OLD_CLASSES].sort());
    expect(root.dataset.elevenRoute).toBeDefined();
    expect(root.dataset.elevenClient).toBeUndefined();
    expect([...running.keys()]).toEqual(['old-only', 'both', 'partly']);
    expect(installHooks).toHaveBeenCalled();
    expect(configs.at(-1)).toMatchObject({
      followingRecent: true,
      pace: ['timeline', 'replies'],
      expandPosts: 3,
    });
    expect((await chrome.storage.local.get('client')).client ?? 'old').toBe('old');
  });
});

describe('when the page script installs its hooks', () => {
  it('is at document_start on an old page', async () => {
    await open(OLD);
    expect(installHooks.mock.calls).toEqual([['old']]);
  });

  it('is with the first sign of the old client on one that looked new, before it is parsed', async () => {
    const steps = await open(OLD_WITH_LANGUAGE);
    await steps.head();
    expect(installHooks).not.toHaveBeenCalled();
    await steps.body();
    expect(installHooks.mock.calls).toEqual([['old']]);
    await steps.parsed();
    expect(installHooks).toHaveBeenCalledTimes(1);
  });

  it('is with the first x-web bundle on the shell, switched on', async () => {
    switchOn();
    const steps = await open(SHELL);
    expect(installHooks).not.toHaveBeenCalled();
    await steps.head();
    expect(installHooks.mock.calls).toEqual([['new']]);
  });

  it('is at document_start on a server-rendered new page, switched on', async () => {
    switchOn();
    await open(SERVER_RENDERED);
    expect(installHooks.mock.calls).toEqual([['new']]);
  });
});

describe.each([
  ['a server-rendered new page', SERVER_RENDERED],
  ['a shell page', SHELL],
])('%s', (_name, page) => {
  it('is left alone with the switch off, from start to finish', async () => {
    localStorage.setItem('eleven:presentation', JSON.stringify({ classes: ['eleven'], vars: {} }));
    const steps = await open(page);
    expect(elevenClasses()).toEqual([]);
    await steps.head();
    await steps.body();
    expect(elevenClasses()).toEqual([]);
    await steps.parsed();
    firstRender();
    await tick();

    expect(steps.engine.getClient()).toBe('new');
    expect(elevenClasses()).toEqual([]);
    expect(document.getElementById('eleven-vars')).toBeNull();
    expect(root.dataset.elevenClient).toBe('new');
    expect(root.dataset.elevenRoute).toBeUndefined();
    expect(running.size).toBe(0);
    expect(installHooks).not.toHaveBeenCalled();
    for (const config of configs) {
      expect(config).toMatchObject({ followingRecent: false, pace: [], expandPosts: 0 });
    }
    expect(localStorage.getItem('eleven:presentation:new')).toBeNull();
    expect(localStorage.getItem('eleven:page-config:new')).toBeNull();
    expect((await chrome.storage.local.get('client')).client).toBe('new');
  });

  it('runs what supports it with the switch on', async () => {
    switchOn();
    const { engine } = await load(page);

    expect(engine.getClient()).toBe('new');
    expect(elevenClasses()).toEqual(NEW_CLASSES);
    expect(root.dataset.elevenClient).toBe('new');
    expect(root.dataset.elevenRoute).toBeDefined();
    expect(Object.fromEntries(running)).toEqual({
      both: { width: 7 },
      partly: { mark: true, look: 'asis' },
    });
    expect(installHooks).toHaveBeenCalledWith('new');
    expect(configs.at(-1)).toMatchObject({
      followingRecent: false,
      pace: ['replies'],
      expandPosts: 0,
    });
  });
});

describe('the caches', () => {
  it('stay apart when pages of both clients are opened in turn', async () => {
    switchOn();
    const { cachedPageConfig } = await import('../src/core/bridge.ts');
    await load(OLD);
    await load(SHELL);
    // The old client keeps the names it always had, so an update loses nobody's cache.
    expect(localStorage.getItem('eleven:presentation')).toContain('eleven-old-only');
    expect(localStorage.getItem('eleven:presentation:new')).not.toContain('eleven-old-only');
    expect(cachedPageConfig('old')).toMatchObject({ followingRecent: true, expandPosts: 3 });
    expect(cachedPageConfig('new')).toMatchObject({ followingRecent: false, expandPosts: 0 });

    // Before the settings have loaded there is only the cache: each page starts with its own.
    const sync = vi.mocked(chrome.storage.sync.get);
    sync.mockImplementationOnce(() => new Promise<never>(() => {}));
    await open(OLD);
    expect(elevenClasses()).toEqual(OLD_CLASSES);
    expect(configs).toEqual([expect.objectContaining({ followingRecent: true })]);

    sync.mockImplementationOnce(() => new Promise<never>(() => {}));
    const shell = await open(SHELL);
    expect(elevenClasses()).toEqual([]);
    await shell.head();
    expect(elevenClasses()).toEqual(NEW_CLASSES);
    expect(configs).toEqual([expect.objectContaining({ followingRecent: false })]);

    // Looked new, turned out old: nothing of the new client's is left.
    sync.mockImplementationOnce(() => new Promise<never>(() => {}));
    const old = await open(OLD_WITH_ALL);
    expect(elevenClasses()).toEqual(NEW_CLASSES);
    await old.body();
    expect(elevenClasses().sort()).toEqual([...OLD_CLASSES].sort());
    expect(configs.at(-1)).toMatchObject({ followingRecent: true });
    expect(root.dataset.elevenClient).toBeUndefined();
  });
});

describe('what Eleven keeps on <html>', () => {
  it('goes back after React’s first render wipes it, and only what is missing', async () => {
    switchOn();
    await load(SHELL);
    const route = root.dataset.elevenRoute;
    const host = document.createElement('div');
    host.id = 'eleven-settings-host';
    document.body.append(host);
    root.dataset.elevenSettings = '';
    await tick();

    firstRender();
    document.getElementById('eleven-vars')?.remove();
    await tick();

    expect([...root.classList]).toEqual(['x-own', ...NEW_CLASSES]);
    expect(root.dataset.elevenClient).toBe('new');
    expect(root.dataset.elevenRoute).toBe(route);
    expect(root.dataset.elevenSettings).toBe('');
    expect(document.getElementById('eleven-vars')?.textContent).toContain(
      '--eleven-both-width:7px',
    );
  });

  it('goes back together with settings opened before that render', async () => {
    switchOn();
    vi.stubGlobal('matchMedia', () => ({ matches: false }));
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe() {}
        disconnect() {}
      },
    );
    await load(SHELL);
    const { openSettings, toggleSettings } = await import('../src/ui/settings/view.ts');
    openSettings({ focus: 'eleven' });
    const host = document.getElementById('eleven-settings-host');

    firstRender();
    document.body.replaceChildren(document.createElement('main'));
    root.dataset.theme = 'dark';
    await tick();

    expect([...document.querySelectorAll('#eleven-settings-host')]).toEqual([host]);
    expect([...root.classList]).toEqual(['x-own', ...NEW_CLASSES]);
    expect(root.dataset.elevenSettings).toBe('');
    const frame = host?.shadowRoot?.querySelector<HTMLElement>('.frame');
    expect(frame?.style.getPropertyValue('color-scheme')).toBe('dark');

    toggleSettings();
    firstRender();
    await tick();
    expect(document.getElementById('eleven-settings-host')).toBeNull();
    expect(root.dataset.elevenSettings).toBeUndefined();
  });

  it('is written once per wipe, and not at all for changes of X’s own', async () => {
    switchOn();
    await load(SHELL);
    const add = vi.spyOn(root.classList, 'add');
    root.classList.toggle('x-own');
    await tick();
    expect(add).not.toHaveBeenCalled();
    firstRender();
    await tick();
    expect(add).toHaveBeenCalledTimes(1);
    add.mockRestore();
  });

  it('is given up when something keeps taking it off', async () => {
    switchOn();
    await load(SHELL);
    let wipes = 0;
    const rival = new MutationObserver(() => {
      if (!root.classList.contains('eleven')) return;
      wipes++;
      root.className = '';
    });
    rival.observe(root, { attributes: true });
    root.className = '';
    await tick();
    rival.disconnect();
    expect(wipes).toBeGreaterThan(0);
    expect(wipes).toBeLessThanOrEqual(20);
  });

  it('leaves the settings mark off once the settings are closed', async () => {
    await load(SHELL);
    root.dataset.elevenSettings = '';
    await tick();
    delete root.dataset.elevenSettings;
    await tick();
    expect(root.dataset.elevenSettings).toBeUndefined();
  });

  it('is not watched on the old client', async () => {
    await load(OLD);
    root.removeAttribute('class');
    await tick();
    expect(elevenClasses()).toEqual([]);
  });

  it('follows a change of settings, not what was there before it', async () => {
    switchOn();
    const { engine } = await load(SHELL);
    engine.updateSettings((s) => ({ ...s, features: { both: { on: false } } }));
    await tick();
    firstRender();
    await tick();
    expect(root.classList.contains('eleven-both')).toBe(false);
    expect(root.classList.contains('eleven-partly')).toBe(true);
    expect(running.has('both')).toBe(false);
  });
});

describe('stateOn', () => {
  const feature = (rest: Partial<Feature>): Feature =>
    defineFeature({
      id: 'made-up',
      name: '',
      description: '',
      default: true,
      options,
      ...rest,
    } as Feature);
  const stateOf = (f: Feature, client: 'old' | 'new') => {
    const state = resolve({}, [f]).features[f.id];
    if (!state) throw new Error('unresolved');
    return stateOn(f, state, client);
  };
  const asSet = { on: true, options: { mark: true, look: 'small' } };

  it('is what the reader set on the old client, whatever newClient says', () => {
    for (const newClient of [undefined, true, ['mark'], []] as const) {
      expect(stateOf(feature({ newClient }), 'old')).toEqual(asSet);
    }
  });

  it('is off on the new client while the switch is off', () => {
    expect(stateOf(feature({ newClient: true }), 'new').on).toBe(false);
    const f = feature({ newClient: true });
    expect(settingsOn(resolve({}, [f]), [f], 'new').enabled).toBe(false);
  });

  it('goes by newClient on the new client: missing, true, a list', () => {
    switchOn();
    expect(stateOf(feature({}), 'new').on).toBe(false);
    expect(stateOf(feature({ newClient: true }), 'new')).toEqual(asSet);
    expect(stateOf(feature({ newClient: ['look'] }), 'new')).toEqual({
      on: true,
      options: { mark: false, look: 'small' },
    });
  });

  it('turns a list of choices off when none of the supported ones is set', () => {
    switchOn();
    const list = feature({ default: 'options', newClient: ['mark'] });
    expect(stateOf(list, 'new').on).toBe(true);
    const off = resolve({ features: { 'made-up': { opts: { mark: false } } } }, [list]);
    expect(off.features['made-up']?.on).toBe(true);
    expect(settingsOn(off, [list], 'new').features['made-up']?.on).toBe(false);
  });

  it('is off when an unsupported option has no neutral value to fall back on', () => {
    switchOn();
    const { neutral: _, ...look } = options.look;
    expect(stateOf(feature({ options: { ...options, look }, newClient: ['mark'] }), 'new').on).toBe(
      false,
    );
  });

  it('keeps a feature the reader turned off, off', () => {
    switchOn();
    expect(stateOf(feature({ default: false, newClient: true }), 'new').on).toBe(false);
  });
});
