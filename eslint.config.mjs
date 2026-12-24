import js from '@eslint/js'
import globals from 'globals'
import reactHooks from 'eslint-plugin-react-hooks'
import reactRefresh from 'eslint-plugin-react-refresh'
import tseslint from 'typescript-eslint'
import { defineConfig, globalIgnores } from 'eslint/config'

// Directory of this config, for tsconfig paths.
const repoRoot = import.meta.dirname

/**
 * Config blocks for a workspace package under `packages/`: type-aware rules, no `console`, and an
 * import allow-list that enforces the layering of roadmap section 3.1. Relative imports, and
 * `vitest`, are always allowed.
 *
 * @param {object} options
 * @param {string} options.name Directory name under `packages/`.
 * @param {string} [options.allowedImports] Regex alternatives of the allowed module specifiers.
 * @param {string} [options.typeOnlyImports] Regex alternatives of the module specifiers the package
 *   may import types from, with `import type`, and nothing else.
 * @param {string} [options.testImports] Regex alternatives of the module specifiers that test
 *   files (`*.test.ts`) may import as well.
 * @param {string} options.importRule Message shown when another module is imported.
 * @param {Record<string, boolean | 'readonly' | 'writable' | 'off'>} options.globals Globals of the package runtime.
 * @returns {import('eslint').Linter.Config[]} The package block, and the block of its tests when
 *   `testImports` is given.
 */
function packageConfig({
  name,
  allowedImports,
  typeOnlyImports,
  testImports,
  importRule,
  globals: packageGlobals,
}) {
  const importRestriction = (allowed) => [
    'error',
    {
      patterns: [
        {
          regex: `^(?!${[allowed, typeOnlyImports, '\\.{1,2}/', 'vitest(/config)?$'].filter(Boolean).join('|')})`,
          message: importRule,
        },
        ...(typeOnlyImports
          ? [
              {
                regex: `^(${typeOnlyImports})`,
                allowTypeImports: true,
                message: `${importRule} Use import type: only types may come from this module.`,
              },
            ]
          : []),
      ],
    },
  ]

  const blocks = [
    {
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
        // The typescript-eslint version of the rule, for `allowTypeImports`.
        'no-restricted-imports': 'off',
        '@typescript-eslint/no-restricted-imports': importRestriction(allowedImports),
      },
    },
  ]
  if (testImports) {
    blocks.push({
      name: `beltwork/${name}-tests`,
      files: [`packages/${name}/**/*.test.ts`],
      rules: {
        '@typescript-eslint/no-restricted-imports': importRestriction(
          [allowedImports, testImports].filter(Boolean).join('|'),
        ),
      },
    })
  }
  return blocks
}

const clockMessage = 'Read the current time from services.clock.now() (see apps/api/src/clock.ts).'
const sqlClockMessage =
  'Pass the clock time as a parameter instead of the database now() or current_timestamp.'
// Matches now(), current_timestamp, localtimestamp and friends in SQL text, any case.
const sqlClockText = '/now\\s*\\(|current_(timestamp|date|time)|localtime/i'

/**
 * `no-restricted-syntax` entries that forbid reading the wall clock through the global `Date`.
 * `new Date(ms)` and `new Date(iso)` stay allowed for date arithmetic and parsing.
 *
 * @param {string} message Message shown on a match.
 */
function wallClockSyntaxRestrictions(message) {
  return [
    { selector: "NewExpression[callee.name='Date'][arguments.length=0]", message },
    // `Date()` without `new` returns the current time as a string.
    { selector: "CallExpression[callee.name='Date']", message },
    // `Date.now`, called or not (`const read = Date.now` reads it later).
    { selector: "MemberExpression[object.name='Date'][property.name='now']", message },
    { selector: "MemberExpression[object.name='Date'][property.value='now']", message },
  ]
}

/**
 * `no-restricted-syntax` entries of the API clock rule: every way of reading the wall clock
 * through the global `Date`, and the database clock in `sql` template text.
 */
const clockSyntaxRestrictions = [
  ...wallClockSyntaxRestrictions(clockMessage),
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

const domainTimeMessage =
  'The domain takes the time as a parameter: it never reads the clock (see docs/architecture.md, Domain Package).'
const domainRandomMessage =
  'The domain takes randomness as a parameter (a Random01 source): it never reads a random source of its own.'

const domainGlobalMessage =
  'The domain is pure: it uses no Node or browser global (no I/O, timers, process or DOM). Pass what it needs as a parameter.'
const domainDynamicImportMessage =
  'The domain loads no module at run time: import() would get around its import allow-list.'

/**
 * Names the domain may not read as globals: every Node and browser global that is not part of
 * the language itself. `Date`, `Math` and the other language globals stay, and the rules below
 * forbid their impure parts.
 */
const domainRestrictedGlobals = Object.keys({ ...globals.node, ...globals.browser }).filter(
  (name) => !(name in globals.es2022),
)

/**
 * Restrictions of the domain package beyond its static imports: no Node or browser global, also
 * through `globalThis`, no `import()`, no wall clock and no random source of its own.
 *
 * The compiler does not guard this in `npm run typecheck`: the package's `tsconfig.json` asks for
 * no ambient types, but it covers the tests and the Vitest config, and the Vitest types bring
 * `@types/node` in. Only the build (`tsconfig.build.json`, without tests) compiles with no Node
 * and no DOM types.
 */
const domainPurityRules = {
  'no-restricted-globals': [
    'error',
    {
      globals: domainRestrictedGlobals.map((name) => ({ name, message: domainGlobalMessage })),
      checkGlobalObject: true,
    },
  ],
  'no-restricted-syntax': [
    'error',
    ...wallClockSyntaxRestrictions(domainTimeMessage),
    { selector: 'ImportExpression', message: domainDynamicImportMessage },
  ],
  'no-restricted-properties': [
    'error',
    { object: 'globalThis', property: 'Date', message: domainTimeMessage },
    { object: 'performance', property: 'now', message: domainTimeMessage },
    { object: 'Math', property: 'random', message: domainRandomMessage },
    { object: 'crypto', property: 'getRandomValues', message: domainRandomMessage },
    { object: 'crypto', property: 'randomUUID', message: domainRandomMessage },
  ],
}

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
 * - `e2e`: Playwright end-to-end suite, with type-aware rules.
 * - `apps/api`: Fastify API, with type-aware rules for `apps/api/src`. All source code but the clock
 *   implementation, scripts and tests reads the time from the injected clock only, and event
 *   handlers do not read it at all. Application code (`src/application`) imports no SQL, Drizzle,
 *   `pg`, Fastify, adapter or service module (but the pure mining config reader).
 * - `packages/game-config`: config schemas and loader, with type-aware rules.
 * - `packages/contracts`: HTTP schemas shared by the API and the web client, with type-aware
 *   rules. It runs in both, so it gets no Node or browser globals.
 * - `packages/domain`: pure game rules, with type-aware rules. It imports only types from
 *   `@beltwork/game-config` (and `fast-check` in tests), may not read a Node or browser global, and never
 *   reads the clock or a random source of its own.
 */
export default defineConfig([
  globalIgnores([
    '**/node_modules/',
    '**/dist/',
    '**/coverage/',
    'apps/api/drizzle/',
    'e2e/test-results/',
    'e2e/playwright-report/',
  ]),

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
    // The end-to-end suite runs in Node (Playwright), with type-aware rules: a forgotten `await`
    // on a page action is the classic flaky end-to-end test, and `no-floating-promises` catches it.
    name: 'beltwork/e2e',
    files: ['e2e/**/*.ts'],
    extends: [js.configs.recommended, tseslint.configs.recommendedTypeChecked],
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'module',
      globals: globals.node,
      parserOptions: {
        project: './e2e/tsconfig.json',
        tsconfigRootDir: repoRoot,
      },
    },
    rules: {
      'no-console': 'error',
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
    // clock time they happen to run at, so they may not reach the clock at all. The one exception is
    // the handler that opens a contract week: it dates nothing, and the week it must ensure is the
    // one of the current time, not of its `due_at` (ADR-0011, section 6).
    name: 'beltwork/api-clock-handlers',
    files: [
      'apps/api/src/services/domain-events/handlers/**/*.ts',
      'apps/api/src/services/domain-events/game-domain-event-utils.ts',
    ],
    ignores: [
      '**/*.test.ts',
      'apps/api/src/services/domain-events/handlers/contract-week-open.handler.ts',
    ],
    rules: {
      'no-restricted-syntax': ['error', ...clockSyntaxRestrictions, ...handlerClockRestrictions],
    },
  },

  {
    // Roadmap section 3.1: application code depends on the domain, contracts and port interfaces,
    // never on SQL, Drizzle, `pg`, Fastify or the adapters that implement its ports. The services
    // (`src/services`) still hold SQL, so they are forbidden too, all but the mining config reader,
    // which is pure.
    name: 'beltwork/api-application',
    files: ['apps/api/src/application/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              regex:
                '^(drizzle-orm|pg|fastify)(/|$)|/(db|infra|routes|http)/|/services/(?!mining-config\\.service\\.js$)',
              message:
                'Application code may not import SQL, Fastify, adapters or services: declare a port in application/ports and implement it in infra/.',
            },
          ],
        },
      ],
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

  packageConfig({
    name: 'domain',
    typeOnlyImports: '@beltwork/game-config$',
    testImports: 'fast-check$',
    importRule:
      '@beltwork/domain may import only types from @beltwork/game-config, fast-check in tests, and its own files.',
    globals: {},
  }),

  packageConfig({
    name: 'bots',
    allowedImports: 'zod$|@beltwork/(contracts|domain|game-config)$',
    testImports: '@beltwork/game-config/loader$',
    importRule:
      '@beltwork/bots may import only zod, the contracts, the domain, the game-config types and its own files.',
    globals: {},
  }),

  {
    // A bot takes its clock and its random source as ports, like the domain takes them as parameters.
    name: 'beltwork/bots-purity',
    files: ['packages/bots/**/*.ts'],
    rules: domainPurityRules,
  },

  {
    name: 'beltwork/bots-vitest-config',
    files: ['packages/bots/vitest.config.ts'],
    rules: {
      '@typescript-eslint/no-restricted-imports': 'off',
    },
  },

  {
    // Roadmap section 3.1: the domain contains no I/O, no clock and no randomness without a seed.
    name: 'beltwork/domain-purity',
    files: ['packages/domain/**/*.ts'],
    rules: domainPurityRules,
  },

  {
    // Roadmap section 3.2: the scenarios play the rules on the repository's config, so they may
    // load it with the game-config loader. They are not part of the package build, have their own
    // tsconfig with the Node types, and import the rules through `src` like the unit tests.
    name: 'beltwork/domain-scenarios',
    files: ['packages/domain/test/**/*.ts'],
    languageOptions: {
      parserOptions: {
        project: './packages/domain/test/tsconfig.json',
        tsconfigRootDir: repoRoot,
      },
    },
    rules: {
      '@typescript-eslint/no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              regex: '^(?!@beltwork/game-config(/loader)?$|vitest$|\\.{1,2}/)',
              message:
                'Domain scenarios may import the rules through ../../src, @beltwork/game-config with its loader, and vitest.',
            },
          ],
        },
      ],
    },
  },

  {
    // The economy harness plays the bots of the live game through an API of its own, so it alone
    // may import their behaviour and the shapes of the API's answers.
    name: 'beltwork/domain-harness-bots',
    files: ['packages/domain/test/harness/**/*.ts'],
    rules: {
      '@typescript-eslint/no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              regex: '^(?!@beltwork/(game-config(/loader)?|bots|contracts)$|vitest$|\\.{1,2}/)',
              message:
                'The economy harness may import the rules through ../../src, @beltwork/game-config with its loader, @beltwork/bots, @beltwork/contracts and vitest.',
            },
          ],
        },
      ],
    },
  },

  {
    // The command line of the economy harness (`npm run economy:simulate`, roadmap item P7-06)
    // reads its options and prints the report, so it alone may use `process` and Node built-ins.
    // The harness it runs stays pure: the same config and options always give the same report.
    name: 'beltwork/domain-harness-cli',
    files: ['packages/domain/test/harness/simulate.ts'],
    rules: {
      'no-restricted-globals': [
        'error',
        {
          globals: domainRestrictedGlobals
            .filter((name) => name !== 'process')
            .map((name) => ({ name, message: domainGlobalMessage })),
          checkGlobalObject: true,
        },
      ],
      '@typescript-eslint/no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              regex: '^(?!@beltwork/game-config/loader$|node:util$|\\./)',
              message:
                'The harness command line may import the game-config loader, node:util and the harness.',
            },
          ],
        },
      ],
    },
  },

  {
    // The Vitest config of the domain resolves the workspace sources with Vite's conditions, as the
    // API's does; it is tooling, not part of the rules.
    name: 'beltwork/domain-vitest-config',
    files: ['packages/domain/vitest.config.ts'],
    rules: {
      '@typescript-eslint/no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              regex: '^(?!vite$|vitest/config$)',
              message: 'The Vitest config of the domain may import only vite and vitest/config.',
            },
          ],
        },
      ],
    },
  },
])
