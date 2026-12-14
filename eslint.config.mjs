import { dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import js from '@eslint/js'
import globals from 'globals'
import reactHooks from 'eslint-plugin-react-hooks'
import reactRefresh from 'eslint-plugin-react-refresh'
import tseslint from 'typescript-eslint'
import { defineConfig, globalIgnores } from 'eslint/config'

// Directory of this config, for tsconfig paths. Derived from import.meta.url because
// import.meta.dirname needs Node 20.11, and engines allows any Node 20.
const repoRoot = dirname(fileURLToPath(import.meta.url))

/**
 * Config block for a workspace package under `packages/`: type-aware rules, no `console`, and an
 * import allow-list that enforces the layering of roadmap section 3.1. Relative imports, and
 * `vitest` in tests and the Vitest config, are always allowed.
 *
 * @param {object} options
 * @param {string} options.name Directory name under `packages/`.
 * @param {string} options.allowedImports Regex alternatives of the allowed module specifiers.
 * @param {string} options.importRule Message shown when another module is imported.
 * @param {Record<string, boolean | 'readonly' | 'writable' | 'off'>} options.globals Globals of the package runtime.
 */
function packageConfig({ name, allowedImports, importRule, globals: packageGlobals }) {
  return {
    name: `beltwork/${name}`,
    files: [`packages/${name}/**/*.ts`],
    extends: [js.configs.recommended, tseslint.configs.recommendedTypeChecked],
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'module',
      globals: packageGlobals,
      parserOptions: {
        project: `./packages/${name}/tsconfig.json`,
        tsconfigRootDir: repoRoot,
      },
    },
    rules: {
      'no-console': 'error',
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              regex: `^(?!${allowedImports}|\\.{1,2}/|vitest(/config)?$)`,
              message: importRule,
            },
          ],
        },
      ],
    },
  }
}

const clockMessage = 'Read the current time from services.clock.now() (see apps/api/src/clock.ts).'
const sqlClockMessage =
  'Pass the clock time as a parameter instead of the database now() or current_timestamp.'
// Matches now(), current_timestamp, localtimestamp and friends in SQL text, any case.
const sqlClockText = '/now\\s*\\(|current_(timestamp|date|time)|localtime/i'

/**
 * `no-restricted-syntax` entries of the clock rule: every way of reading the wall clock through
 * the global `Date`, and the database clock in `sql` template text. `new Date(ms)` and
 * `new Date(iso)` stay allowed for date arithmetic and parsing.
 */
const clockSyntaxRestrictions = [
  { selector: "NewExpression[callee.name='Date'][arguments.length=0]", message: clockMessage },
  // `Date()` without `new` returns the current time as a string.
  { selector: "CallExpression[callee.name='Date']", message: clockMessage },
  // `Date.now`, called or not (`const read = Date.now` reads it later).
  { selector: "MemberExpression[object.name='Date'][property.name='now']", message: clockMessage },
  { selector: "MemberExpression[object.name='Date'][property.value='now']", message: clockMessage },
  {
    selector: `TaggedTemplateExpression[tag.name='sql'] TemplateElement[value.raw=${sqlClockText}]`,
    message: sqlClockMessage,
  },
  {
    selector: `CallExpression[callee.object.name='sql'][callee.property.name='raw'] Literal[value=${sqlClockText}]`,
    message: sqlClockMessage,
  },
]

/** `no-restricted-properties` entries of the clock rule: other handles on the wall clock. */
const clockPropertyRestrictions = [
  { object: 'globalThis', property: 'Date', message: clockMessage },
  { object: 'performance', property: 'now', message: clockMessage },
]

const handlerClockMessage =
  'Event handlers use effectiveAt (the event due_at), not the clock: see docs/architecture.md 4.10.'

/**
 * `no-restricted-syntax` entries that keep the clock out of event handlers: `services.clock`,
 * `x['clock']` and `const { clock } = services`. A later block replaces the rule's options for the
 * files it matches, so the handler block repeats `clockSyntaxRestrictions` before these.
 */
const handlerClockRestrictions = [
  { selector: "MemberExpression[property.name='clock']", message: handlerClockMessage },
  { selector: "MemberExpression[property.value='clock']", message: handlerClockMessage },
  { selector: "ObjectPattern > Property[key.name='clock']", message: handlerClockMessage },
]

/**
 * Single ESLint flat config for the whole monorepo.
 *
 * Each block below targets one workspace through its `files` globs:
 * - `scripts/` and root `*.mjs` files: Node ESM tooling scripts.
 * - `apps/web`: React client (browser globals, React hooks and refresh rules).
 * - `apps/api`: Fastify API, with type-aware rules for `apps/api/src`. All source code but the clock
 *   implementation, scripts and tests reads the time from the injected clock only, and event
 *   handlers do not read it at all.
 * - `packages/game-config`: config schemas and loader, with type-aware rules.
 * - `packages/contracts`: HTTP schemas shared by the API and the web client, with type-aware
 *   rules. It runs in both, so it gets no Node or browser globals.
 */
export default defineConfig([
  globalIgnores(['**/node_modules/', '**/dist/', '**/coverage/', 'apps/api/drizzle/']),

  {
    name: 'beltwork/scripts',
    files: ['*.mjs', 'scripts/**/*.mjs'],
    extends: [js.configs.recommended],
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'module',
      globals: globals.node,
    },
  },

  {
    name: 'beltwork/web',
    files: ['apps/web/**/*.{ts,tsx}'],
    extends: [
      js.configs.recommended,
      tseslint.configs.recommended,
      reactHooks.configs.flat.recommended,
      reactRefresh.configs.vite,
    ],
    languageOptions: {
      ecmaVersion: 2020,
      globals: globals.browser,
    },
  },

  {
    name: 'beltwork/api',
    files: ['apps/api/**/*.ts'],
    extends: [js.configs.recommended, tseslint.configs.recommended],
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'module',
      globals: globals.node,
    },
  },

  {
    name: 'beltwork/api-source',
    files: ['apps/api/src/**/*.ts'],
    extends: [tseslint.configs.recommendedTypeChecked],
    languageOptions: {
      parserOptions: {
        // tsconfig.test.json covers all of src, tests included.
        project: './apps/api/tsconfig.test.json',
        tsconfigRootDir: repoRoot,
      },
    },
    rules: {
      'no-console': 'error',
    },
  },

  {
    // Roadmap item P1-03: one source of time. The clock implementation (`src/clock.ts`), scripts
    // and tests are excluded below; the composition root only passes the clock along.
    name: 'beltwork/api-clock',
    files: ['apps/api/src/**/*.ts'],
    ignores: [
      'apps/api/src/clock.ts',
      'apps/api/src/scripts/**',
      'apps/api/src/test/**',
      '**/*.test.ts',
    ],
    rules: {
      'no-restricted-syntax': ['error', ...clockSyntaxRestrictions],
      'no-restricted-properties': ['error', ...clockPropertyRestrictions],
    },
  },

  {
    // Event handlers date everything with the event's `effectiveAt` (its `due_at`), never with the
    // clock time they happen to run at, so they may not reach the clock at all.
    name: 'beltwork/api-clock-handlers',
    files: [
      'apps/api/src/services/domain-events/handlers/**/*.ts',
      'apps/api/src/services/domain-events/game-domain-event-utils.ts',
    ],
    ignores: ['**/*.test.ts'],
    rules: {
      'no-restricted-syntax': ['error', ...clockSyntaxRestrictions, ...handlerClockRestrictions],
    },
  },

  packageConfig({
    name: 'game-config',
    allowedImports: 'zod$|node:',
    importRule: '@beltwork/game-config may import only zod, Node built-ins and its own files.',
    globals: globals.node,
  }),

  packageConfig({
    name: 'contracts',
    allowedImports: 'zod$',
    importRule: '@beltwork/contracts may import only zod and its own files.',
    globals: {},
  }),
])
