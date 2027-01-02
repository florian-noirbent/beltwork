import { defineConfig } from '@lingui/conf'
import { formatter } from '@lingui/format-po'
import { createSwcExtractor } from '@lingui/native-tools'
import { DEFAULT_LANGUAGE, LANGUAGES } from './packages/contracts/src/languages'
import { gameConfigExtractor } from './scripts/i18n/gameConfigExtractor'

/**
 * One file per language, `locales/<language>.po`, holds every text a player reads: the web app, the
 * emails of the API and the names and texts of `gameconfig/`. `npm run i18n:extract` updates them
 * (`docs/translations.md`).
 */
export default defineConfig({
  sourceLocale: DEFAULT_LANGUAGE,
  locales: [...LANGUAGES],
  catalogs: [
    {
      path: '<rootDir>/locales/{locale}',
      include: ['apps/web/src', 'apps/api/src', 'gameconfig'],
      exclude: ['**/node_modules/**', '**/*.test.*', '**/test/**', '**/test-support/**'],
    },
  ],
  extractors: [gameConfigExtractor, createSwcExtractor()],
  format: formatter({ lineNumbers: false }),
  orderBy: 'message',
  // The page has one language from start to end, so `Trans` needs no provider around it.
  runtimeConfigModule: { Trans: ['@/i18n/Trans', 'Trans'] },
})
