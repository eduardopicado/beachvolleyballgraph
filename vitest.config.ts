import { defineConfig } from 'vitest/config';

export default defineConfig({
  // Off in tests, as in every build that has not asked for it (vite.config.ts).
  define: { __TOURNAMENT_PHOTOS__: 'false' },
  test: {
    include: ['shared/**/*.test.ts', 'ingest/**/*.test.ts', 'web/src/**/*.test.ts', 'tools/**/*.test.ts'],
    environment: 'node',
    coverage: {
      include: ['shared/**/*.ts', 'ingest/**/*.ts', 'web/src/**/*.{ts,tsx}'],
      // Half of the count. The screens are mostly the browser tests' to reach,
      // and tools/coverage.ts adds what those ran to this.
      exclude: ['**/*.test.ts'],
      reporter: ['text-summary', 'json'],
      reportsDirectory: 'coverage/unit',
    },
  },
});
