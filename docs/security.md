# Security

This document lists the threats Beltwork's API and web image defend against, the control that
answers each one, and the risks that are known and not handled yet. It was written by the security
pass (roadmap item `P8-06`) and describes the code as it is. Market abuse (scripts that watch or
race the hubs, account farming for contract budgets) has its own threat model in
[ADR-0013](adr/0013-market-abuse-guards.md), section 6.

## Assets and trust boundaries

- **Accounts.** A player signs in as a guest (`Start now`), with an email and a password, or with
  Google. A signed-in browser holds one session cookie; the session row is in `sessions`.
- **Game state.** Stations, inventories, wallets and ledger entries. Every command acts on the
  station of the session's player only: the routes load the player's own station aggregate, so a
  request cannot name another player's building, operation or trip.
- **Secrets.** `SESSION_COOKIE_SECRET` (signs the cookie), `METRICS_TOKEN` (reads the metrics), the
  password hashes in `players`.
- **Boundaries.** The browser, which runs the web app on `WEB_APP_URL`; the API, the only component
  that talks to PostgreSQL; the worker, which runs the domain events and serves no player; the
  reverse proxy of a deployment, if any (`TRUST_PROXY`).

## Threats and controls

| Threat                                                                   | Control                                                                                                                                                                                                                                                                                                                    | Where                                                             | Test                                                        |
| ------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------- | ----------------------------------------------------------- |
| A forged or tampered session cookie                                      | The cookie carries a random 32-byte token and its HMAC-SHA256 under `SESSION_COOKIE_SECRET`, checked in constant time. Production refuses the public default secret and any secret under 32 characters.                                                                                                                    | `utils/cookies.ts`, `env-schema.ts`                               | `cookies.test.ts`, `env-schema.test.ts`                     |
| A stolen cookie read by a script, or sent over plain HTTP                | The cookie is `HttpOnly`, `SameSite=Lax`, and `Secure` in production. The API sends `Strict-Transport-Security` in production.                                                                                                                                                                                             | `utils/cookies.ts`, `http/security.ts`                            | `cookies.test.ts`, `security.test.ts`                       |
| Cross-site request forgery                                               | `SameSite=Lax` keeps the cookie off cross-site `POST`s. A `POST`, `PUT`, `PATCH` or `DELETE` whose `Origin` is not the web app's answers `403 origin_not_allowed`, which also covers a page on a sibling subdomain (same site, other origin). CORS allows only `WEB_APP_URL` in production.                                | `http/security.ts`, `http/plugins.ts`                             | `security.test.ts`, `plugins.test.ts`                       |
| A page of another origin opening the live update stream                  | Opening `GET /v1/stream`, a `stream` route, gets the origin check of state-changing requests, so a sibling subdomain cannot hold a player's stream slots or make the API authenticate them. CORS keeps the events from any other origin anyway.                                                                            | `http/security.ts`, `http/route-keys.ts`                          | `security.test.ts`, `route-keys.test.ts`                    |
| A live update stream that outlives its session                           | The stream authenticates the session cookie when it opens (`401`) and again at every heartbeat (`STREAM_HEARTBEAT_MS`); a stream whose session ended or was replaced closes. `journal` events go to their player's streams only, and no event carries game state.                                                          | `routes/stream.routes.ts`, `http/live-update-streams.ts`          | `stream.routes.test.ts`, `live-update-streams.test.ts`      |
| Exhausting connections or database work with open streams                | The `stream` budget counts every opening per address (30 a minute by default). A player holds at most `STREAM_MAX_PER_PLAYER` streams (4) and a process `STREAM_MAX_TOTAL` (1000), then `429 stream_limit_reached`. One `LISTEN` connection per process serves all streams; hub price events are merged.                   | `http/live-update-streams.ts`, `http/rate-limit.ts`               | `live-update-streams.test.ts`, `contracts.test.ts`          |
| A session token that survives a sign-in or a change of credentials       | Sign-in (`start-now`, `login`, `google`) revokes the session the browser held before. Saving an email and a password revokes every session of the player and issues a new one; linking Google replaces the current session.                                                                                                | `routes/auth.routes.ts`, `services/session.service.ts`            | `auth.routes.test.ts` (session rotation)                    |
| Guessing a password                                                      | A saved password has 8 to 128 characters (`newPasswordSchema`). Passwords are hashed with scrypt and a random salt. The sign-in routes draw on the `auth` rate limit (20 requests per minute per address by default).                                                                                                      | `packages/contracts/src/auth.ts`, `utils/passwords.ts`            | `schemas.test.ts`, `passwords.test.ts`                      |
| Learning which emails have an account from the sign-in time              | A sign-in with an unknown email, or with an account that has no password, still hashes the password once, so `401 invalid_credentials` takes as long in every case.                                                                                                                                                        | `utils/passwords.ts` (`verifySignInPassword`)                     | `passwords.test.ts`                                         |
| Flooding the server with writes, mass guest creation                     | Every `POST`, `PUT`, `PATCH` and `DELETE` of `apiRoutes` draws on a rate-limit budget per client address: `auth` (sign-in, guest creation, credentials), `trade` (quotes and trip commit) or `write` (every other command, 300 per minute by default). A contract test fails when a state-changing route names no budget.  | `http/rate-limit.ts`, `packages/contracts/src/route.ts`           | `rate-limit.test.ts`, `routes.test.ts`, `contracts.test.ts` |
| A client that chooses its own rate-limit key with `X-Forwarded-For`      | No proxy is trusted by default; `TRUST_PROXY` names the proxies that may set the header, and a hop count is refused.                                                                                                                                                                                                       | `http/plugins.ts`, `env-schema.ts`                                | `plugins.test.ts`, `env-schema.test.ts`                     |
| Abandoned guests piling up (players, stations and their rows)            | Logout deletes a guest without credentials (no email, no password, no linked identity). Every hour, `world.guests.cleanup.v1` deletes up to 100 guests that nobody can sign in as any more: no email, no password, no linked identity, no live session, created at least a day earlier.                                    | `services/guest-cleanup.service.ts`                               | `guest-cleanup.test.ts`                                     |
| A response of the API rendered as a page, sniffed as a script, or framed | Every response, the live update stream included, carries `Content-Security-Policy: default-src 'none'; frame-ancestors 'none'`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer` and `Cross-Origin-Resource-Policy: same-site`.                                                  | `http/security.ts`                                                | `security.test.ts`                                          |
| The web app framed (clickjacking), or a `<base>` or `<object>` injected  | The nginx image sends `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, a `Permissions-Policy` and a CSP with `frame-ancestors 'none'; base-uri 'self'; object-src 'none'; form-action 'self'`. React escapes every text it renders, display names included. | `apps/web/security-headers.conf`                                  | none (static configuration)                                 |
| One malformed cookie of the site breaking every request                  | A cookie pair with an invalid percent-encoding is skipped.                                                                                                                                                                                                                                                                 | `utils/cookies.ts`                                                | `cookies.test.ts`, `auth.routes.test.ts`                    |
| Error responses or logs that leak internals or secrets                   | An unexpected error answers `500 internal_error` with no message, stack or SQL. The logger redacts the parameters of a failed query, which can hold a password hash.                                                                                                                                                       | `http/error-handler.ts`, `utils/log-serializers.ts`               | `error-handler.test.ts`, `log-serializers.test.ts`          |
| Reading the metrics                                                      | `GET /metrics` needs `Authorization: Bearer <METRICS_TOKEN>`, compared in constant time; production refuses to start without a token of at least 32 characters.                                                                                                                                                            | `observability/metrics-auth.ts`                                   | `health.routes.test.ts`, `metrics-server.test.ts`           |
| Moving the game clock of a live server                                   | `POST /v1/test/clock/advance` exists only when `TEST_CLOCK_ENABLED` is `true`, which the environment schema refuses in production; without it the route is not registered and answers `404`.                                                                                                                               | `env-schema.ts`, `routes/index.ts`, `routes/test-clock.routes.ts` | `env-schema.test.ts`, `test-clock.routes.test.ts`           |
| A forged Google identity                                                 | The ID token is verified against `GOOGLE_CLIENT_ID` and the allowed issuers, and an unverified email is refused.                                                                                                                                                                                                           | `utils/google.ts`                                                 | `google.test.ts`                                            |
| A vulnerable dependency                                                  | CI runs `npm run audit:deps`: any known vulnerability of a production dependency, or a high or critical one of any dependency, fails the build.                                                                                                                                                                            | `.github/workflows/ci.yml`                                        | the CI job itself                                           |

## Known risks not handled yet

These are open, either because they need a decision of the owner or because they belong to a
later item. Each one says why it is not fixed here.

- **A session lasts 30 days from its creation and is never extended.** A guest who plays every day
  is signed out after 30 days and, having no credentials, can never come back; the guest cleanup
  then deletes the station. Extending a session on use (a sliding expiry) would fix it, and is a
  decision on how long a session lives.
- **Changing the password does not ask for the current one.** A stolen session can set a new email
  and password and so take the account over. Asking for the current password (or a fresh sign-in)
  changes the account page and its flow.
- **Emails are not verified.** A player can save any email. Google sign-in attaches a Google
  identity to the existing player with the same email, so someone who saves a victim's email with
  a password of their own keeps access when the victim later signs in with Google (account
  pre-hijacking). It also lets someone hold an email that is not theirs. Verifying emails, or not
  attaching Google to a player whose email was never verified, is a product decision.
- **`409 email_already_used` tells whether an email has an account.** Saving credentials or linking
  Google answers it for a taken email. It needs a session and draws on the `auth` budget, so it is
  slow to abuse; hiding it needs the email verification above.
- **Linking Google can half-succeed.** When a guest links a Google account whose email another
  player has, the identity is linked and the route answers `409 email_already_used`, because the
  two writes are not in one transaction. The guest can then sign in with Google but keeps
  `auth_type` `guest` and no email, and the session is not replaced. Logout and the guest cleanup
  keep such a player, because the linked identity still signs them in.
- **The web app's Content-Security-Policy does not restrict scripts, styles or connections.** The
  app loads Google Identity Services and calls the API on the origin of `VITE_API_URL`, a build
  argument, so the full policy belongs to the deployment (`P8-07`) and needs a test in a browser.
- **Rate limits are kept in the memory of one API process and keyed by address.** Several API
  instances would each count apart, and players behind one address share a budget. A shared store
  belongs to the deployment. The same holds for the limits of open live update streams: each API
  instance allows `STREAM_MAX_PER_PLAYER` streams to one player.
- **The web app's policy must allow the live update stream.** `EventSource` is governed by the
  `connect-src` of the Content-Security-Policy, like `fetch`, so the policy that `P8-07` writes must
  allow the API origin there, and a reverse proxy in front of the API must not buffer
  `text/event-stream` responses. A blocked stream costs freshness only: the pages then poll.
- **Display names are free text** (1 to 100 characters, trimmed). They are shown to other players
  on the leaderboards and are not moderated.
- **The origin check lets a request without `Origin` through.** Browsers send it with every
  state-changing request, so only clients that are not browsers omit it, and those carry no
  player's cookie on their own.
