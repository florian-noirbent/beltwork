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

| Files                            | Rules                                                                                                                                                                                                                                                                                                                      |
| -------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `scripts/**/*.mjs`, root `*.mjs` | `@eslint/js` recommended, Node globals.                                                                                                                                                                                                                                                                                    |
| `apps/web/**/*.{ts,tsx}`         | `@eslint/js` recommended, `typescript-eslint` recommended, `react-hooks` recommended, `react-refresh` (Vite preset), browser globals.                                                                                                                                                                                      |
| `apps/api/**/*.ts`               | `@eslint/js` recommended, `typescript-eslint` recommended, Node globals.                                                                                                                                                                                                                                                   |
| `apps/api/src/**/*.ts`           | Adds `typescript-eslint` recommended-type-checked (including `no-floating-promises` and the `no-unsafe-*` rules) with type information from `apps/api/tsconfig.test.json`, which covers tests too. Adds `no-console`: log through the Fastify logger (`app.log`, `request.log`, or `services.logger` in services) instead. |

`@typescript-eslint/no-explicit-any` is an error in every TypeScript block.

The web block has no type-aware rules yet: it uses `typescript-eslint` recommended without type
information. Turning on recommended-type-checked for `apps/web` is deferred to a later roadmap
item, once the web lint work (P0-02a, P0-02b) has made web lint pass.

## Command Usage

- Format all files: `npm run format`
- Check formatting: `npm run format:check`
- Lint everything (scripts, web, API): `npm run lint`. It fails until the web lint work (P0-02a,
  P0-02b) lands, because `apps/web` still has lint errors.
- Lint one workspace: `npm run lint --workspace @beltwork/web` or `--workspace @beltwork/api`
- Typecheck the API (source and tests) and web: `npm run typecheck`
