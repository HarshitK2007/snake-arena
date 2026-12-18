import { defineConfig } from '@playwright/test';

/**
 * Browser tests run against the production build (vite preview) using the
 * locally installed Microsoft Edge (Chromium) so no browser download is needed.
 */
export default defineConfig({
  testDir: './tests/e2e',
  timeout: 90_000,
  expect: { timeout: 10_000 },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [['list']],
  outputDir: 'test-results',
  use: {
    baseURL: 'http://127.0.0.1:4173',
    channel: 'msedge',
    headless: true,
    screenshot: 'only-on-failure',
    trace: 'off',
    video: 'off',
  },
  webServer: {
    command: 'bun run build && bun run preview',
    url: 'http://127.0.0.1:4173',
    reuseExistingServer: false,
    timeout: 180_000,
  },
  projects: [
    {
      name: 'desktop',
      testMatch: /desktop\.spec\.ts|offline\.spec\.ts/,
      use: { viewport: { width: 1280, height: 720 } },
    },
    {
      name: 'mobile-portrait',
      testMatch: /mobile\.spec\.ts|offline\.spec\.ts/,
      use: { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 },
    },
    {
      name: 'mobile-landscape',
      testMatch: /mobile\.spec\.ts/,
      use: { viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 },
    },
  ],
});
