import { defaultServerConditions } from 'vite'
import { defineConfig } from 'vitest/config'

/**
 * Workspace packages export their TypeScript sources under the `@beltwork/source` condition, so
 * tests need no build. Vite's default server conditions are kept after it.
 */
const conditions = ['@beltwork/source', ...defaultServerConditions]

export default defineConfig({
  resolve: {
    conditions,
  },
  ssr: {
    resolve: {
      conditions,
    },
  },
  test: {
    // Every test file truncates the same database, so two files never run at the same time.
    maxWorkers: 1,
  },
})
