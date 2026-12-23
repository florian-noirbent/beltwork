import { defaultServerConditions } from 'vite'
import { defineConfig } from 'vitest/config'

/**
 * Workspace packages export their TypeScript sources under the `@beltwork/source` condition, so the
 * tests run against `packages/*` without building them first.
 */
const conditions = ['@beltwork/source', ...defaultServerConditions]

export default defineConfig({
  resolve: { conditions },
  ssr: { resolve: { conditions } },
})
