# @beltwork/web

React single-page client for Beltwork, built with Vite, React Router and Tailwind CSS. The API is
authoritative: the web app renders API state and sends player actions back to it.

## Environment

Copy `.env.example` to `.env`. Vite compiles these values into the bundle at build time: the
Docker image takes them as build arguments, and a change needs a rebuild (root `README.md`,
"Docker").

| Variable                | Purpose                                                                                    |
| ----------------------- | ------------------------------------------------------------------------------------------ |
| `VITE_API_URL`          | Base URL of the API. Defaults to `http://localhost:3000`.                                  |
| `VITE_GOOGLE_CLIENT_ID` | Google OAuth client id for Google sign-in. When empty, the Google button reports an error. |

## Scripts

Run from the repository root with `--workspace @beltwork/web`, or from `apps/web`:

| Script      | What it does                                                 |
| ----------- | ------------------------------------------------------------ |
| `dev`       | Vite dev server (`npm run dev:web` from the root).           |
| `build`     | Typecheck (`tsc -b`) and production build into `dist/`.      |
| `typecheck` | `tsc -b` only.                                               |
| `test`      | Vitest with jsdom and Testing Library (`src/test/setup.ts`). |
| `lint`      | ESLint with the web block of the root `eslint.config.mjs`.   |
| `preview`   | Serve the production build locally.                          |

## Structure

- `src/main.tsx`, `src/App.tsx`: entry point, routes and providers.
- `src/features/`: API clients and context per domain (auth, station, journal).
- `src/hooks/`: state orchestration hooks.
- `src/pages/`: route pages, with map and station canvas renderers.
- `src/components/`: shared presentational components.

[`docs/web_architecture.md`](../../docs/web_architecture.md) explains the architecture, data flow
and patterns in detail. Lint rules and formatting are in
[`docs/style-guide.md`](../../docs/style-guide.md).
