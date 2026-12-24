import { defineConfig } from 'vitest/config'

/**
 * Runs the tests of every workspace together, for `npm run coverage` only: one report then counts
 * the package code that the API and web tests exercise. `npm test` uses each workspace's own config.
 */
export default defineConfig({
  test: {
    projects: ['packages/*', 'apps/*'],
    coverage: {
      // Vitest matches these from the root, or from the workspace when `--project` picks one.
      include: [
        '{packages,apps}/*/src/**/*.{ts,tsx}',
        'src/**/*.{ts,tsx}',
        'apps/web/build/**/*.ts',
      ],
      exclude: ['**/*.{test,bench}.{ts,tsx}', '**/*.d.ts', '**/src/test/**', '**/test-support/**'],
      // A failed test must not hide the numbers.
      reportOnFailure: true,
      reporter: ['text-summary', 'html', 'json-summary'],
    },
  },
})
