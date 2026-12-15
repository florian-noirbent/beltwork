import { defaultServerConditions } from 'vite'
import { defineConfig } from 'vitest/config'

/**
 * Workspace packages export their TypeScript sources under the `@beltwork/source` condition. The
 * rules in `src` import only types from them, but the scenarios in `test` load the repository's
 * config with `@beltwork/game-config/loader`, which must resolve without a build. Vite's default
 * server conditions are kept after it, so other dependencies resolve as usual.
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
    // `src` holds the unit tests of the rules; `test/scenarios` the scripted play sessions that
    // run them on the repository's config (roadmap section 3.2).
    include: ['src/**/*.test.ts', 'test/**/*.test.ts'],
  },
})
