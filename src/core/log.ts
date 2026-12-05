// Quiet by default. Turn on in the page console: localStorage.setItem('eleven:debug', '1')
let enabled = false;
try {
  enabled = localStorage.getItem('eleven:debug') === '1';
} catch {}

export function debug(...args: unknown[]) {
  if (enabled) console.debug('[eleven]', ...args);
}
