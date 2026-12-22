import type { XClient } from '../x/client.ts';
import type { Feature } from './feature.ts';
import type { Settings } from './settings.ts';

/**
 * Settings become classes on <html> so most features are pure CSS:
 *   eleven                        master switch, present whenever Eleven is on
 *   eleven-<feature>              feature enabled
 *   eleven-<feature>--<option>    toggle option on
 *   eleven-<feature>--<option>-<value>  choice option value
 * Range options become CSS variables: --eleven-<feature>-<option>.
 */
export interface Presentation {
  classes: string[];
  vars: Record<string, string>;
}

const kebab = (s: string) => s.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);

/** `settings` are the ones for the page's client (settingsOn in feature.ts). */
export function present(settings: Settings, features: readonly Feature[]): Presentation {
  const classes: string[] = [];
  const vars: Record<string, string> = {};
  if (!settings.enabled) return { classes, vars };

  classes.push('eleven');
  for (const feature of features) {
    const state = settings.features[feature.id];
    if (!state?.on) continue;
    const prefix = `eleven-${feature.id}`;
    classes.push(prefix);
    for (const [key, option] of Object.entries(feature.options ?? {})) {
      const value = state.options[key];
      const name = `${prefix}--${kebab(key)}`;
      if (option.type === 'toggle' && value === true) classes.push(name);
      if (option.type === 'choice') classes.push(`${name}-${value}`);
      if (option.type === 'range')
        vars[`--eleven-${feature.id}-${kebab(key)}`] = `${value}${option.unit ?? ''}`;
    }
  }
  return { classes, vars };
}

/** Kept per client, so neither starts with the other's classes. The old client's key came first. */
const cacheKey = (client: XClient) =>
  client === 'new' ? 'eleven:presentation:new' : 'eleven:presentation';
let applied: Presentation = { classes: [], vars: {} };
let varsStyle: HTMLStyleElement | undefined;

/**
 * Applies a presentation to <html>, touching only what changed. Variables live in our own
 * <style> rather than <html style>, which X writes to.
 */
export function apply(next: Presentation, client: XClient) {
  const root = document.documentElement;
  const keep = new Set(next.classes);
  for (const name of applied.classes) if (!keep.has(name)) root.classList.remove(name);
  root.classList.add(...next.classes);

  varsStyle ??= Object.assign(document.createElement('style'), { id: 'eleven-vars' });
  if (!varsStyle.isConnected) root.append(varsStyle);
  const declarations = Object.entries(next.vars).map(([name, value]) => `${name}:${value};`);
  varsStyle.textContent = `:root{${declarations.join('')}}`;

  applied = next;
  try {
    localStorage.setItem(cacheKey(client), JSON.stringify(next));
  } catch {}
}

/** Puts back what is missing of the applied presentation, when X has wiped <html>. */
export function reapply() {
  const root = document.documentElement;
  const missing = applied.classes.filter((name) => !root.classList.contains(name));
  if (missing.length) root.classList.add(...missing);
  if (applied.classes.length && varsStyle && !varsStyle.isConnected) root.append(varsStyle);
}

/**
 * Re-applies the client's last presentation synchronously at document_start, before storage has
 * answered, so X never paints un-customized. With none, nothing of another client's is left.
 */
export function applyCached(client: XClient) {
  try {
    const cached = JSON.parse(
      localStorage.getItem(cacheKey(client)) ?? 'null',
    ) as Presentation | null;
    if (cached && Array.isArray(cached.classes)) return apply(cached, client);
  } catch {}
  unapply();
}

/**
 * Takes every Eleven class and variable off <html>, including classes this page load didn't
 * apply. The caches are left alone: this is for a page Eleven sits out (X's new client, see
 * x/client.ts), not a change of settings.
 */
export function unapply() {
  const root = document.documentElement;
  for (const name of [...root.classList]) {
    if (name === 'eleven' || name.startsWith('eleven-')) root.classList.remove(name);
  }
  varsStyle?.remove();
  applied = { classes: [], vars: {} };
}
