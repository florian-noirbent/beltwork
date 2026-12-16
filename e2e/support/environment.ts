/**
 * Where the end-to-end tests find the stack. The defaults are the address `npm run e2e:stack`
 * publishes: the reverse proxy of the deployment (`deploy/compose.yml` with
 * `deploy/compose.e2e.yml`), which serves the web app and routes `/v1/` to the API on the same
 * origin. Set the variables to run the suite against another stack.
 */

/** Origin of the web app: `E2E_WEB_URL`, by default the proxy of the end-to-end stack. */
export const webUrl = process.env.E2E_WEB_URL ?? 'http://localhost:5174'

/**
 * Origin of the API: `E2E_API_URL`, by default the origin of the web app, where the proxy routes
 * `/v1/` to the API.
 */
export const apiUrl = process.env.E2E_API_URL ?? webUrl
