import { defineConfig } from 'vitest/config';

export default defineConfig({
  // No .env files: .env.local holds the store credentials (scripts/stores.ts), not test settings.
  envDir: false,
  test: {
    environment: 'jsdom',
    include: ['tests/**/*.test.ts'],
    setupFiles: ['tests/setup.ts'],
  },
});
