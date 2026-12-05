// Minimal in-memory chrome.* for code that touches extension APIs.
import { vi } from 'vitest';

const area = () => {
  let data: Record<string, unknown> = {};
  return {
    get: vi.fn(async (key: string) => (key in data ? { [key]: data[key] } : {})),
    set: vi.fn(async (items: Record<string, unknown>) => {
      data = { ...data, ...items };
    }),
    clear: () => {
      data = {};
    },
  };
};

Object.assign(globalThis, {
  chrome: {
    storage: {
      sync: area(),
      local: area(),
      onChanged: { addListener: vi.fn(), removeListener: vi.fn() },
    },
    runtime: {
      getManifest: () => ({ version: '0.0.0-test' }),
      onMessage: { addListener: vi.fn() },
    },
  },
});
