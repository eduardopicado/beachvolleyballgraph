import { defineConfig } from 'vitest/config';

export default defineConfig({
  // Off in tests, as in every build that has not asked for it (vite.config.ts).
  define: { __TOURNAMENT_PHOTOS__: 'false' },
  test: {
    include: ['shared/**/*.test.ts', 'ingest/**/*.test.ts', 'web/src/**/*.test.ts'],
    environment: 'node',
    coverage: {
      include: ['shared/**/*.ts', 'ingest/**/*.ts', 'web/src/**/*.ts'],
      // Unit execution only. Component sources (.tsx) and Playwright
      // execution are outside this report, even for shared helpers.
      exclude: ['**/*.test.ts'],
      reporter: ['text-summary', 'html', 'json-summary'],
    },
  },
});
