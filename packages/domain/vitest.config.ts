import { defaultServerConditions } from 'vite'
import { defineConfig } from 'vitest/config'

/**
 * Lets the scenarios load `@beltwork/game-config/loader` from its TypeScript sources, without a
 * build. Vite's default conditions are kept after it, so other dependencies resolve as usual.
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
    // `src` holds the unit tests of the rules; `test/scenarios` the scripted play sessions on the
    // repository's config.
    include: ['src/**/*.test.ts', 'test/**/*.test.ts'],
  },
})
