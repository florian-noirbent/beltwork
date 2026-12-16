/**
 * Where the end-to-end tests find the stack. The defaults are the ports the `e2e` profile of
 * `docker-compose.yml` publishes; set the variables to run the suite against another stack.
 */

/** Origin of the web app: `E2E_WEB_URL`, by default the `e2e-web` service. */
export const webUrl = process.env.E2E_WEB_URL ?? 'http://localhost:5174'

/** Origin of the API: `E2E_API_URL`, by default the `e2e-api` service. */
export const apiUrl = process.env.E2E_API_URL ?? 'http://localhost:3001'
