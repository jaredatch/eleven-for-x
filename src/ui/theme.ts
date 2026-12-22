/** X's current look, so Eleven's own UI matches light or dark and the user's accent color. */
export function theme(): Record<string, string> {
  if (document.documentElement.dataset.elevenClient === 'new') return newClientTheme();
  const bg = getComputedStyle(document.body).backgroundColor;
  const [r = 0, g = 0, b = 0, a = 1] = bg.match(/[\d.]+/g)?.map(Number) ?? [];
  // Until X paints (e.g. the panel opened from a deep link during load) the body is transparent.
  const painted = a > 0;
  const dark = painted ? 0.2126 * r + 0.7152 * g + 0.0722 * b < 128 : matchMedia(DARK).matches;
  return {
    '--bg': dark ? (painted ? bg : '#000') : '#fff',
    '--accent': accentColor(),
    'color-scheme': dark ? 'dark' : 'light',
  };
}

const DARK = '(prefers-color-scheme: dark)';

/**
 * X's new client says light or dark in `data-theme` on <html>, and follows the device without it.
 * Its colors are variables on <html>, which reach into a shadow root, so they are handed on as
 * they are; the values after them are for before its stylesheet has loaded.
 */
function newClientTheme(): Record<string, string> {
  const set = document.documentElement.dataset.theme;
  const dark = set === 'dark' || (set !== 'light' && matchMedia(DARK).matches);
  return {
    '--bg': `var(--x-bg-primary, ${dark ? '#000' : '#fff'})`,
    '--fg': `var(--x-fg-primary, ${dark ? '#fff' : '#000'})`,
    '--muted': `var(--x-fg-secondary, ${dark ? '#999' : '#666'})`,
    '--border': `var(--x-border-divider, ${dark ? '#fff3' : '#0000000f'})`,
    '--accent': 'var(--x-fg-brand, rgb(29, 155, 240))',
    'color-scheme': dark ? 'dark' : 'light',
  };
}

/** Calls back whenever X may have changed its look, until `signal` aborts. */
export function onThemeChange(callback: () => void, signal: AbortSignal) {
  const observer = new MutationObserver(callback);
  // The old client's theme is inline styles on <body>, the new one's an attribute on <html>,
  // where Eleven's mark of the client is what says how to read it (React can wipe both).
  observer.observe(document.body, { attributes: true, attributeFilter: ['style'] });
  observer.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ['data-theme', 'data-eleven-client'],
  });
  matchMedia(DARK).addEventListener?.('change', callback, { signal });
  signal.addEventListener('abort', () => observer.disconnect());
}

export function applyTheme(el: HTMLElement) {
  for (const [name, value] of Object.entries(theme())) el.style.setProperty(name, value);
}

/**
 * The user's X accent color (Display settings). X's Post button is always black or white now,
 * so read it from the underline under a selected tab, the one place it reliably shows. Pages
 * without tabs reuse the last color seen.
 */
function accentColor(): string {
  const fallback = 'rgb(29, 155, 240)';
  const tab = document.querySelector('[role="tab"][aria-selected="true"]');
  const bar =
    tab &&
    [...tab.querySelectorAll('div')].find((d) => {
      const bg = getComputedStyle(d).backgroundColor;
      return bg.startsWith('rgb(') && d.getBoundingClientRect().height <= 4;
    });
  try {
    if (bar) {
      const color = getComputedStyle(bar).backgroundColor;
      localStorage.setItem('eleven:accent', color);
      return color;
    }
    return localStorage.getItem('eleven:accent') ?? fallback;
  } catch {
    return bar ? getComputedStyle(bar).backgroundColor : fallback;
  }
}
