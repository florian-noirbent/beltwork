# @beltwork/web

React single-page client for Beltwork, built with Vite, React Router and Tailwind CSS. The API is
authoritative: the web app renders API state and sends player actions back to it.

## Environment

Copy `.env.example` to `.env`. Vite compiles these values into the bundle at build time: the
Docker image takes them as build arguments, and a change needs a rebuild (root `README.md`,
"Docker").

| Variable                      | Purpose                                                                                                                                                |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `VITE_API_URL`                | Base URL of the API. Defaults to `http://localhost:3000`. Empty: the API is on the page's own origin, as in the release images (`docs/deployment.md`). |
| `VITE_GOOGLE_CLIENT_ID`       | Google OAuth client id for Google sign-in. When empty, the Google button reports an error.                                                             |
| `VITE_APPLE_CLIENT_ID`        | Services ID of Sign in with Apple. When empty, the site shows no Apple button.                                                                         |
| `VITE_STRIPE_PUBLISHABLE_KEY` | Publishable key of Stripe, for the payment form of the store. When empty, the store cannot take payments.                                              |

## Scripts

Run from the repository root with `--workspace @beltwork/web`, or from `apps/web`:

| Script      | What it does                                                                                                |
| ----------- | ----------------------------------------------------------------------------------------------------------- |
| `dev`       | Vite dev server (`npm run dev:web` from the root).                                                          |
| `build`     | Typecheck (`tsc -b`) and production build into `dist/`, with the public pages prerendered in each language. |
| `typecheck` | `tsc -b` only.                                                                                              |
| `test`      | Vitest with jsdom and Testing Library (`src/test/setup.ts`).                                                |
| `lint`      | ESLint with the web block of the root `eslint.config.mjs`.                                                  |
| `preview`   | Serve the production build locally.                                                                         |

## Structure

- `src/main.tsx`, `src/App.tsx`: entry point, routes and providers.
- `src/features/`: API clients, models and context per domain (auth, catalog, contracts, journal,
  leaderboard, live updates, market, objectives, shop, site, station, wallet).
- `src/hooks/`: state orchestration hooks.
- `src/pages/`: route pages (login, station, map, journal, market, contracts, leaderboard,
  account, store) and the public site (landing, help, contact, legal, password reset). The station and the map are
  canvas scenes: their renderers are in `src/pages/station/render/` and `src/pages/map/render/`,
  and the shared camera and image loading in `src/pages/render/`.
- `src/components/`: shared presentational components.
- `src/types/`: client-side view types.
- `src/test/`: test setup (`setup.ts`) and fixtures for the canvas and the station context.
- `src/i18n/`: the language of the page and its texts ([`docs/translations.md`](../../docs/translations.md)).
- `src/prerender/`: the public pages that the build draws for search engines.
- `public/`: the game art, served unchanged.
- `build/`: build tooling: `prerender.ts` writes the public pages, `sitemap.xml` and `robots.txt`. Run by
  `vite.config.ts`, the Vite plugin that writes the
  Content-Security-Policy of the build into `index.html`, derived from `VITE_API_URL`,
  `VITE_GOOGLE_CLIENT_ID`, `VITE_APPLE_CLIENT_ID` and `VITE_STRIPE_PUBLISHABLE_KEY` (`contentSecurityPolicy.ts`).

[`docs/web_architecture.md`](../../docs/web_architecture.md) explains the architecture, data flow
and patterns in detail. Lint rules and formatting are in
[`docs/style-guide.md`](../../docs/style-guide.md).
