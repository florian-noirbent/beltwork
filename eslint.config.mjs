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

const apiSourceFiles = ['apps/api/src/**/*.ts']
const apiTestFiles = ['apps/api/src/**/*.test.ts']

/**
 * Single ESLint flat config for the whole monorepo.
 *
 * Each block below targets one workspace through its `files` globs:
 * - `scripts/` and root `*.mjs` files: Node ESM tooling scripts.
 * - `apps/web`: React client (browser globals, React hooks and refresh rules).
 * - `apps/api`: Fastify API, with type-aware rules for `apps/api/src`.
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
    name: 'beltwork/api-type-aware',
    files: apiSourceFiles,
    // Test files are not part of apps/api/tsconfig.json yet, so they cannot be linted with type
    // information. They still get the rules of the `beltwork/api` and `beltwork/api-source` blocks.
    ignores: apiTestFiles,
    extends: [tseslint.configs.recommendedTypeChecked],
    languageOptions: {
      parserOptions: {
        project: './apps/api/tsconfig.json',
        tsconfigRootDir: repoRoot,
      },
    },
  },

  {
    name: 'beltwork/api-source',
    files: apiSourceFiles,
    rules: {
      'no-console': 'error',
    },
  },

  // Rules the API does not pass yet. They are warnings until P0-04 (remove `any` and `console`
  // from the API) fixes the code and deletes these two blocks.
  {
    name: 'beltwork/api-pending',
    files: apiSourceFiles,
    rules: {
      '@typescript-eslint/no-explicit-any': 'warn',
      'no-console': 'warn',
      'no-empty': 'warn',
    },
  },
  {
    name: 'beltwork/api-pending-type-aware',
    files: apiSourceFiles,
    ignores: apiTestFiles,
    rules: {
      '@typescript-eslint/no-floating-promises': 'warn',
      '@typescript-eslint/no-redundant-type-constituents': 'warn',
      '@typescript-eslint/no-unsafe-argument': 'warn',
      '@typescript-eslint/no-unsafe-assignment': 'warn',
      '@typescript-eslint/no-unsafe-call': 'warn',
      '@typescript-eslint/no-unsafe-member-access': 'warn',
      '@typescript-eslint/no-unsafe-return': 'warn',
      '@typescript-eslint/require-await': 'warn',
    },
  },
])
