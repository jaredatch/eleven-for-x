/** X's current look, so Eleven's own UI matches light or dark and the user's accent color. */
export function theme(): Record<string, string> {
  const bg = getComputedStyle(document.body).backgroundColor;
  const [r = 0, g = 0, b = 0, a = 1] = bg.match(/[\d.]+/g)?.map(Number) ?? [];
  // Until X paints (e.g. the panel opened from a deep link during load) the body is transparent.
  const painted = a > 0;
  const dark = painted
    ? 0.2126 * r + 0.7152 * g + 0.0722 * b < 128
    : matchMedia('(prefers-color-scheme: dark)').matches;
  return {
    '--bg': dark ? (painted ? bg : '#000') : '#fff',
    '--accent': accentColor(),
    'color-scheme': dark ? 'dark' : 'light',
  };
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
