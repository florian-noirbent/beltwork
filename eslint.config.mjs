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

/**
 * Single ESLint flat config for the whole monorepo.
 *
 * Each block below targets one workspace through its `files` globs:
 * - `scripts/` and root `*.mjs` files: Node ESM tooling scripts.
 * - `apps/web`: React client (browser globals, React hooks and refresh rules).
 * - `apps/api`: Fastify API, with type-aware rules for `apps/api/src`.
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
