import { defineConfig, devices } from '@playwright/test';
import config from './playwright.config';

// Keep deployment Chromium-only. This small compatibility suite runs on its
// own schedule, with the same production assets, fixtures and preview server.
export default defineConfig({
  ...config,
  testMatch: ['**/index-phone.spec.ts', '**/graph-keyboard.spec.ts', '**/keyboard.spec.ts', '**/records.spec.ts'],
  grep: /390px wide|arrow keys move between players|opening a card moves focus|a graph node opens a card|a long list can be closed/,
  projects: [
    { name: 'firefox', use: devices['Desktop Firefox'] },
    { name: 'webkit', use: devices['Desktop Safari'] },
  ],
});
