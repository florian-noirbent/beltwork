/**
 * Where the end-to-end tests find the stack, by default the address that `npm run e2e:stack`
 * publishes: one proxy that serves the web app and routes `/v1/` to the API.
 */

export const webUrl = process.env.E2E_WEB_URL ?? 'http://localhost:5174'

export const apiUrl = process.env.E2E_API_URL ?? webUrl
