import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    browser: {
      enabled: true,
      provider: 'playwright',
      headless: true,
      instances: [{ browser: 'chromium', launchOptions: { headless: true } }],
    },
    include: ['src/**/*.spec.ts'],
    globals: true,
  },
});