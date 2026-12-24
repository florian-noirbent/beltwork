/** `npm run dev:api`. */
export const DEFAULT_API_URL = 'http://localhost:3000'

/**
 * The base URL of the API, from the `VITE_API_URL` of the build. Empty means the web app's own
 * origin: a deployment, where one reverse proxy serves the web app and routes `/v1/` to the API
 * (`docs/deployment.md`).
 */
export function resolveApiBaseUrl(configured: string | undefined): string {
  return configured ?? DEFAULT_API_URL
}
