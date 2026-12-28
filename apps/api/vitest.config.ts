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
    // Every test file truncates its database, so each worker has its own.
    maxWorkers: 4,
    globalSetup: ['./src/test/workerDatabases.ts'],
    setupFiles: ['./src/test/useWorkerDatabase.ts'],
    // `npm run coverage` runs every workspace: Vitest wants projects with different `maxWorkers` in
    // different groups, which run one after the other.
    sequence: { groupOrder: 1 },
  },
})
