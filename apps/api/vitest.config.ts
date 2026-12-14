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
})
