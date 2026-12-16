/** Where the web app reaches the API when the build sets no `VITE_API_URL`: `npm run dev:api`. */
export const DEFAULT_API_URL = 'http://localhost:3000'

/**
 * Base URL of the API, from the `VITE_API_URL` of the build. The request path (`/v1/...`) is
 * appended to it.
 *
 * - Not set: `DEFAULT_API_URL`, the API of local development.
 * - Empty: the API is on the web app's own origin, and requests go to `/v1/...` there. This is
 *   the build of a deployment, where one reverse proxy serves the web app and routes `/v1/` to
 *   the API (`docs/deployment.md`), so the same image runs on any domain.
 * - Anything else: that URL, such as `http://localhost:3000`.
 *
 * The build's Content-Security-Policy is derived from the same value (`apps/web/build/`).
 *
 * @param configured The `VITE_API_URL` of the build, `undefined` when it is not set.
 * @returns The base URL to prefix request paths with.
 */
export function resolveApiBaseUrl(configured: string | undefined): string {
  return configured ?? DEFAULT_API_URL
}
