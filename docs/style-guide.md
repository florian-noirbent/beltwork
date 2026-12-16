# Beltwork Style Guide

## Purpose

- Keep code predictable and easy to review.
- Prefer mechanical rules that can be linted/formatted.

## JavaScript Script Style (`scripts/*.mjs`)

- Use Node ESM imports.
- Prefer early validation and explicit error messages.
- Keep function calls on one line when readable.
- Keep `throw new Error(...)` on one line when readable.
- Break lines only when readability clearly improves or line length becomes excessive.

## Formatting and Linting

- Formatting: `prettier` (repo-wide).
- Linting: one ESLint flat config at the repository root (`eslint.config.mjs`) with one block per
  workspace. Workspaces have no ESLint config of their own.
- Every lint command runs with `--max-warnings=0`, so a warning fails the gate like an error.
- Linting does not typecheck. Run `npm run typecheck` for that.

### Lint Rule Set

| Files                              | Rules                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| ---------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `scripts/**/*.mjs`, root `*.mjs`   | `@eslint/js` recommended, Node globals.                                                                                                                                                                                                                                                                                                                                                                                                |
| `apps/web/**/*.{ts,tsx}`           | `@eslint/js` recommended, `typescript-eslint` recommended, `react-hooks` recommended, `react-refresh` (Vite preset), browser globals.                                                                                                                                                                                                                                                                                                  |
| `e2e/**/*.ts`                      | `@eslint/js` recommended, `typescript-eslint` recommended-type-checked (including `no-floating-promises`, which catches a page action without `await`) with type information from `e2e/tsconfig.json`, Node globals, `no-console`.                                                                                                                                                                                                     |
| `apps/api/**/*.ts`                 | `@eslint/js` recommended, `typescript-eslint` recommended, Node globals.                                                                                                                                                                                                                                                                                                                                                               |
| `apps/api/src/**/*.ts`             | Adds `typescript-eslint` recommended-type-checked (including `no-floating-promises` and the `no-unsafe-*` rules) with type information from `apps/api/tsconfig.test.json`, which covers tests too. Adds `no-console`: log through the Fastify logger (`app.log`, `request.log`, or `services.logger` in services) instead.                                                                                                             |
| `packages/<name>/**/*.ts`          | `@eslint/js` recommended, `typescript-eslint` recommended-type-checked with the package's own `tsconfig.json`, `no-console`, and an import allow-list (`@typescript-eslint/no-restricted-imports`): `game-config` may import `zod` and Node built-ins, `contracts` only `zod`, and `domain` only types from `@beltwork/game-config` (`import type`), plus `fast-check` in its tests. Relative imports and `vitest` are always allowed. |
| `packages/domain/**/*.ts`          | Adds the purity rules: no Node or browser global (`no-restricted-globals`, also through `globalThis`), no `import()`, and no `Date.now()`, `new Date()` without arguments, `Date()` or `Math.random`. Time and randomness are parameters.                                                                                                                                                                                              |
| `packages/domain/test/**/*.ts`     | The scenarios (roadmap section 3.2) keep the purity rules, take their type information from `packages/domain/test/tsconfig.json` (with the Node types), and may import `@beltwork/game-config` and its loader, which reads the repository's config, besides relative files and `vitest`.                                                                                                                                               |
| `packages/domain/vitest.config.ts` | May import only `vite` and `vitest/config`.                                                                                                                                                                                                                                                                                                                                                                                            |

`@typescript-eslint/no-explicit-any` is an error in every TypeScript block.

The web block has no type-aware rules yet: it uses `typescript-eslint` recommended without type
information. Turning on recommended-type-checked for `apps/web` is deferred to a later roadmap
item, now that the web lint work (P0-02a, P0-02b) has made web lint pass.

## Command Usage

- Format all files: `npm run format`
- Check formatting: `npm run format:check`
- Lint everything (scripts, packages, API, web): `npm run lint`
- Lint one workspace: `npm run lint --workspace @beltwork/web` or `--workspace @beltwork/api`
- Typecheck the packages, the API (source and tests) and web: `npm run typecheck`
