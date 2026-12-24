import { defaultServerConditions } from 'vite'
import { defineConfig } from 'vitest/config'

/**
 * Workspace packages export their TypeScript sources under the `@beltwork/source` condition, so
 * tests run against `packages/*` without building them first. Vite's default server conditions
 * are kept after it, so other dependencies resolve as usual.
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
    // Every test file truncates the same database, so two files never run at the same time. The
    // group keeps this limit apart from the other workspaces when the root config runs them all.
    maxWorkers: 1,
    sequence: { groupOrder: 1 },
  },
})
