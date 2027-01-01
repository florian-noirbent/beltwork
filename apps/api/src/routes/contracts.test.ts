import {
  API_ERROR_CODES,
  apiErrorResponseSchema,
  apiRoutes,
  listApiRoutes,
  requestErrorResponses,
  type ApiErrorCode,
  type RouteContract,
  type RouteResponses,
} from '@beltwork/contracts'
import { and, eq, sql } from 'drizzle-orm'
import Fastify, {
  type FastifyInstance,
  type InjectOptions,
  type LightMyRequestResponse,
} from 'fastify'
import { describe, expect, it, vi, type RunnerTask } from 'vitest'
import { lastDeliveryInstant } from '@beltwork/domain'
import { z } from 'zod'
import { env } from '../config.js'
import type { ChatModerator } from '../application/ports/chat-moderator.js'
import { WALLET_ENTRIES_PAGE_SIZE } from '../application/wallet.js'
import { db, pool } from '../db/client.js'
import {
  accounts,
  asteroid,
  helpRequests,
  miningOperations,
  playerJournalEntries,
  players,
  stationBuildings,
  stations,
  purchases,
  vipSubscriptions,
} from '../db/schema.js'
import { IMMEDIATE_OUTBOUND_RECALL_WINDOW_MS } from '../services/mining.service.js'
import { registerErrorHandler } from '../http/error-handler.js'
import { finishConstruction, readPurchases, sendEvent, startBuyer } from '../test/buyerFixtures.js'
import { createTestServices } from '../test/createTestServices.js'
import { FakeEmail } from '../test/fakeEmail.js'
import { bootstrapTestHubs } from '../test/hubFixtures.js'
import { recordScan } from '../test/miningFixtures.js'
import { joinTrader, TEST_TRADE_DOCK_SLOT } from '../test/tradeTripFixtures.js'
import {
  clearTestDatabaseWithIssuingHubs,
  insertWeekRow,
  weekAfter,
} from '../test/contractFixtures.js'
import {
  DELIVERY_TEST_WEEK,
  EXAMPLE_CYCLER_PATH,
  insertDeliveryContracts,
} from '../test/deliveryTripFixtures.js'
import { getSessionCookiePair } from '../test/sessionCookie.js'
import {
  insertBuilding,
  placeBuilding,
  readTestStationId,
  setStationInventory,
  TEST_UPGRADE_FUNDS,
} from '../test/stationFixtures.js'
import { clearTestDatabase } from '../test/testDatabase.js'
import { createTestClock, TEST_CLOCK_START, type TestClock } from '../test/testClock.js'
import { testGameCatalog, testGameConfig } from '../test/testGameConfig.js'
import { buildTestServer } from '../test/testServer.js'
import type { AppleSignIn, BuildServerOptions, GoogleIdentityClaims } from '../types/api.js'
import { registerApiRoutes } from './index.js'

/**
 * Every real response, success and error, parses with the schema its contract declares. The last
 * test checks that each declared response was exercised, or is listed with the reason HTTP cannot
 * produce it.
 */

const runDbTests = process.env.RUN_DB_TESTS === '1'

function idempotencyHeader(key: string | undefined): Record<string, string> {
  return key === undefined ? {} : { 'idempotency-key': key }
}

function routeKey(route: RouteContract): string {
  return `${route.method} ${route.path}`
}

/** The status, plus the error code for an error envelope. */
function responseKey(route: RouteContract, status: number, code?: ApiErrorCode): string {
  return `${routeKey(route)} -> ${status}${code ? ` ${code}` : ''}`
}

/** Found by parsing an envelope for each code. Empty for a body that is not the error envelope. */
function acceptedErrorCodes(schema: z.ZodType): ApiErrorCode[] {
  return API_ERROR_CODES.filter(
    (code) =>
      schema.safeParse({ error: code }).success ||
      schema.safeParse({ error: code, details: [] }).success,
  )
}

function declaredResponseKeys(): string[] {
  return listApiRoutes().flatMap(({ route }) =>
    Object.entries(route.responses).flatMap(([statusText, schema]) => {
      const status = Number(statusText)
      const codes = acceptedErrorCodes(schema)
      return codes.length === 0
        ? [responseKey(route, status)]
        : codes.map((code) => responseKey(route, status, code))
    }),
  )
}

function fillPath(route: RouteContract, params: Record<string, string> = {}): string {
  return route.path.replace(/:(\w+)/g, (_segment, name: string) => {
    const value = params[name]
    if (value === undefined) {
      throw new Error(`no value for :${name} in ${routeKey(route)}`)
    }
    return encodeURIComponent(value)
  })
}

/** Declared responses that no request can trigger in a test, with the reason. */
const UNREACHABLE_RESPONSES = new Map<string, string>([
  [
    responseKey(apiRoutes.auth.startNow, 404, 'player_not_found'),
    'the player is created by the same request, so it always exists',
  ],
  ...[
    apiRoutes.auth.login,
    apiRoutes.auth.loginAlias,
    apiRoutes.auth.googleSignIn,
    apiRoutes.auth.googleLink,
    apiRoutes.auth.appleSignIn,
    apiRoutes.auth.appleLink,
    apiRoutes.auth.accountSettings,
    apiRoutes.auth.resetPassword,
  ].map((route): [string, string] => [
    responseKey(route, 404, 'player_not_found'),
    'the player was found or authenticated earlier in the same request; deleting a player also deletes its sessions',
  ]),
  [
    responseKey(apiRoutes.station.createBuilding, 400, 'invalid_slot_index'),
    'the body schema already bounds slot_index to 1..STATION_SLOT_COUNT, so the same check in the service never fails',
  ],
  [
    responseKey(apiRoutes.mining.recallOperation, 404, 'asteroid_not_found'),
    'mining_operations.asteroid_id references the asteroid without ON DELETE, so the asteroid of an active operation cannot be deleted',
  ],
])

/** As `responseKey` values. */
const exercisedResponses = new Set<string>()

function expectContractResponse<
  Route extends RouteContract,
  Status extends keyof Route['responses'] & number,
>(route: Route, status: Status, response: LightMyRequestResponse): RouteResponses<Route>[Status] {
  expect(response.statusCode, `${routeKey(route)} answered ${response.body}`).toBe(status)

  const schema: z.ZodType | undefined = route.responses[status]
  if (!schema) {
    throw new Error(`${responseKey(route, status)} is not declared in the contract`)
  }

  const isJson = String(response.headers['content-type'] ?? '').startsWith('application/json')
  const body: unknown = response.body === '' ? undefined : isJson ? response.json() : response.body
  const result = schema.safeParse(body)
  if (!result.success) {
    throw new Error(
      `${responseKey(route, status)} does not match its contract:\n${z.prettifyError(result.error)}\nbody: ${response.body}`,
    )
  }

  const envelope = apiErrorResponseSchema.safeParse(result.data)
  exercisedResponses.add(
    responseKey(route, status, envelope.success ? envelope.data.error : undefined),
  )
  return result.data as RouteResponses<Route>[Status]
}

/**
 * Parses the first chunk with the contract's `200` schema. The stream stays open: the caller closes
 * the server.
 */
async function expectContractStream(
  route: RouteContract,
  response: LightMyRequestResponse,
): Promise<string> {
  expect(response.statusCode, routeKey(route)).toBe(200)
  expect(String(response.headers['content-type'])).toMatch(/^text\/event-stream/)
  const schema: z.ZodType | undefined = route.responses[200]
  if (!schema) {
    throw new Error(`${responseKey(route, 200)} is not declared in the contract`)
  }

  const reader = response.stream()
  const chunk = await new Promise<string>((resolve, reject) => {
    reader.once('data', (data: Buffer) => resolve(data.toString('utf8')))
    reader.once('error', reject)
  })
  expect(schema.safeParse(chunk).success, `${responseKey(route, 200)} body`).toBe(true)
  exercisedResponses.add(responseKey(route, 200))
  return chunk
}

/** Nested suites included. */
function listTests(task: RunnerTask): RunnerTask[] {
  return task.type === 'suite' ? task.tasks.flatMap(listTests) : [task]
}

/**
 * `bad` is rejected, `unverified` is an account whose email Google has not verified, and any other
 * token is the account `google-<token>` with the email `<token>@example.com`.
 */
function fakeVerifyGoogleIdToken(idToken: string): Promise<GoogleIdentityClaims> {
  if (idToken === 'bad' || idToken === 'unverified') {
    return Promise.reject(
      new Error(idToken === 'bad' ? 'invalid_google_token' : 'google_email_not_verified'),
    )
  }

  return Promise.resolve({
    sub: `google-${idToken}`,
    email: `${idToken}@example.com`,
    emailVerified: true,
  })
}

/** `bad` is rejected, and any other token is the account `apple-<token>`, without an email. */
const fakeAppleSignIn: AppleSignIn = {
  verifyIdentityToken: (idToken) =>
    idToken === 'bad'
      ? Promise.reject(new Error('invalid'))
      : Promise.resolve({
          sub: `apple-${idToken}`,
          email: idToken === 'taken' ? 'taken@example.com' : null,
        }),
  exchangeCode: () => Promise.reject(new Error('invalid_grant')),
  revokeAccess: () => Promise.resolve(),
}

function buildContractTestServer(
  clock: TestClock = createTestClock(),
  overrides: Pick<BuildServerOptions, 'chatModerator' | 'email'> = {},
): FastifyInstance {
  return buildTestServer({
    checkReadiness: () => Promise.resolve(),
    verifyGoogleIdToken: fakeVerifyGoogleIdToken,
    appleSignIn: fakeAppleSignIn,
    clock,
    ...overrides,
  })
}

async function startGuestSession(app: FastifyInstance): Promise<string> {
  const response = await app.inject({ method: 'POST', url: apiRoutes.auth.startNow.path })
  expectContractResponse(apiRoutes.auth.startNow, 200, response)
  return getSessionCookiePair(response.headers['set-cookie'])
}

async function insertAsteroid(x: number, y: number): Promise<string> {
  const [row] = await db
    .insert(asteroid)
    .values({
      templateId: 'metal_rich',
      x,
      y,
      remainingUnits: 5_000,
      isDepleted: false,
    })
    .returning({ id: asteroid.id })

  if (!row) {
    throw new Error('failed to insert asteroid')
  }

  return row.id
}

const unknownUuid = '7b0f1f8e-3c55-4a8e-9a43-1f1f1f1f1f1f'

describe('route contracts', () => {
  it('serves exactly the routes declared in apiRoutes', async () => {
    const app = Fastify()
    const servedRoutes: string[] = []
    app.addHook('onRoute', (routeOptions) => {
      const methods = [routeOptions.method].flat()
      for (const method of methods) {
        // Fastify adds a HEAD route for every GET route on its own.
        if (method !== 'HEAD') {
          servedRoutes.push(`${method} ${routeOptions.url}`)
        }
      }
    })

    registerApiRoutes(app, createTestServices())
    await app.ready()

    const declaredRoutes = listApiRoutes().map(({ route }) => routeKey(route))
    expect(new Set(declaredRoutes).size).toBe(declaredRoutes.length)
    expect([...servedRoutes].sort()).toEqual([...declaredRoutes].sort())
  })

  describe('health', () => {
    it('answers the probes with their contract bodies', async () => {
      const app = buildContractTestServer()
      expectContractResponse(
        apiRoutes.health.live,
        200,
        await app.inject({ method: 'GET', url: apiRoutes.health.live.path }),
      )
      expectContractResponse(
        apiRoutes.health.ready,
        200,
        await app.inject({ method: 'GET', url: apiRoutes.health.ready.path }),
      )

      const failingApp = buildTestServer({
        checkReadiness: () => Promise.reject(new Error('database unavailable')),
      })
      expectContractResponse(
        apiRoutes.health.ready,
        503,
        await failingApp.inject({ method: 'GET', url: apiRoutes.health.ready.path }),
      )
    })

    it('answers the metrics as text, and 401 without the token when one is set', async () => {
      const route = apiRoutes.health.metrics
      const openMetrics = expectContractResponse(
        route,
        200,
        await buildContractTestServer().inject({ method: 'GET', url: route.path }),
      )
      expect(openMetrics).toContain('# TYPE beltwork_http_requests_total counter')

      const app = Fastify()
      registerErrorHandler(app)
      registerApiRoutes(app, createTestServices({ env: { ...env, METRICS_TOKEN: 'scrape-token' } }))
      const refused = expectContractResponse(
        route,
        401,
        await app.inject({ method: 'GET', url: route.path }),
      )
      expect(refused).toEqual({ error: 'unauthorized' })
    })
  })

  describe('catalog', () => {
    it('answers the catalog, then 304 to a request that sends its ETag', async () => {
      const app = buildContractTestServer()
      const route = apiRoutes.catalog.getCatalog
      const first = await app.inject({ method: 'GET', url: route.path })
      const body = expectContractResponse(route, 200, first)
      expect(body.resources.length).toBeGreaterThan(0)

      const revalidated = await app.inject({
        method: 'GET',
        url: route.path,
        headers: { 'if-none-match': String(first.headers.etag) },
      })
      expectContractResponse(route, 304, revalidated)
    })
  })

  describe('site', () => {
    it('answers the publisher, and the contact form with and without emails', async () => {
      const { getSite, sendContactMessage } = apiRoutes.site
      const withEmail = buildContractTestServer(undefined, { email: new FakeEmail() })
      const withoutEmail = buildContractTestServer()
      expectContractResponse(
        getSite,
        200,
        await withoutEmail.inject({ method: 'GET', url: getSite.path }),
      )

      const email = 'visitor@example.com'
      const message = { topic: 'question', email, message: 'Hello' }
      const send = (app: FastifyInstance, payload: Record<string, unknown>) =>
        app.inject({ method: 'POST', url: sendContactMessage.path, payload })
      expectContractResponse(sendContactMessage, 200, await send(withEmail, message))
      expectContractResponse(sendContactMessage, 400, await send(withEmail, {}))
      expectContractResponse(sendContactMessage, 503, await send(withoutEmail, message))
    })
  })

  describe('unauthenticated requests', () => {
    it('answers 401 unauthorized on every route that needs a session', async () => {
      const app = buildContractTestServer()
      // `/metrics` answers 401 for a missing METRICS_TOKEN, not a missing session: the health
      // tests cover it.
      const protectedRoutes = listApiRoutes().filter(({ route }) => {
        const schema: z.ZodType | undefined = route.responses[401]
        return (
          route !== apiRoutes.health.metrics &&
          schema !== undefined &&
          acceptedErrorCodes(schema).includes('unauthorized')
        )
      })
      expect(protectedRoutes.map(({ name }) => name)).toContain('station.getStation')

      for (const { route } of protectedRoutes) {
        // Inputs are left invalid on purpose: the session is checked before any input.
        const url = fillPath(route, {
          buildingId: 'x',
          id: 'x',
          operationId: 'x',
          hubId: 'x',
          resource: 'x',
          contractId: 'x',
          dealId: 'x',
          jobId: 'x',
          messageId: 'x',
          playerId: 'x',
          tripId: 'x',
        })
        const response = await app.inject({ method: route.method, url })
        const body = expectContractResponse(route, 401, response)
        expect(body).toEqual({ error: 'unauthorized' })
      }
    })
  })

  describe('request errors outside the route contracts', () => {
    it('answers them with the envelopes of requestErrorResponses', async () => {
      const app = buildContractTestServer()

      const unknownRoute = await app.inject({ method: 'GET', url: '/v1/nowhere' })
      expect(unknownRoute.statusCode).toBe(404)
      expect(requestErrorResponses[404].parse(unknownRoute.json())).toEqual({ error: 'not_found' })

      // The JSON body is parsed before the session is checked, so no session is needed.
      const malformedBody = await app.inject({
        method: 'POST',
        url: apiRoutes.station.createBuilding.path,
        headers: { 'content-type': 'application/json' },
        payload: '{"building_type":',
      })
      expect(malformedBody.statusCode).toBe(400)
      expect(requestErrorResponses[400].parse(malformedBody.json()).details).toEqual([
        {
          code: 'FST_ERR_CTP_INVALID_JSON_BODY',
          message: "Body is not valid JSON but content-type is set to 'application/json'",
        },
      ])

      const unsupportedType = await app.inject({
        method: 'POST',
        url: apiRoutes.auth.login.path,
        headers: { 'content-type': 'application/xml' },
        payload: '<login/>',
      })
      expect(unsupportedType.statusCode).toBe(415)
      expect(requestErrorResponses[415].parse(unsupportedType.json())).toEqual({
        error: 'unsupported_media_type',
      })
    })
  })

  describe('rate-limited requests', () => {
    /** The status a request without session or body gets from the route. */
    type BudgetProbe = { route: RouteContract; status: 400 | 401; max: number }
    const login: BudgetProbe = {
      route: apiRoutes.auth.login,
      status: 400,
      max: env.AUTH_RATE_LIMIT_MAX,
    }
    const commit: BudgetProbe = {
      route: apiRoutes.trade.commitTrip,
      status: 401,
      max: env.TRADE_RATE_LIMIT_MAX,
    }
    const launch: BudgetProbe = {
      route: apiRoutes.mining.startOperation,
      status: 401,
      max: env.WRITE_RATE_LIMIT_MAX,
    }
    const contact: BudgetProbe = {
      route: apiRoutes.site.sendContactMessage,
      status: 400,
      max: env.EMAIL_RATE_LIMIT_MAX,
    }
    const reportChat: BudgetProbe = {
      route: apiRoutes.chat.reportMessage,
      status: 401,
      max: env.REPORT_RATE_LIMIT_MAX,
    }
    const openStream: BudgetProbe = {
      route: apiRoutes.stream.open,
      status: 401,
      max: env.STREAM_RATE_LIMIT_MAX,
    }

    it.each([
      ['auth', login, commit],
      ['trade', commit, login],
      ['write', launch, commit],
      ['email', contact, login],
      ['report', reportChat, contact],
      ['stream', openStream, launch],
    ] as const)(
      'answers 429 rate_limited on every route of the %s budget once it is used, and not on the other budget',
      async (budget, used, other) => {
        const app = buildContractTestServer()
        const inBudget = listApiRoutes().filter(({ route }) => route.rateLimit === budget)
        expect(inBudget.map(({ route }) => route)).toContain(used.route)
        const send = (route: RouteContract) =>
          app.inject({
            method: route.method,
            url: route.path,
            ...(route.method === 'GET' ? {} : { payload: {} }),
          })

        // Invalid or unauthenticated requests use the budget too, and need no database.
        for (let i = 0; i < used.max; i += 1) {
          expectContractResponse(used.route, used.status, await send(used.route))
        }

        // The routes of a budget share it, and the limit is checked before the session.
        for (const { route } of inBudget) {
          const response = await send(route)
          expect(expectContractResponse(route, 429, response)).toEqual({ error: 'rate_limited' })
          expect(response.headers['retry-after']).toBeDefined()
        }
        // The other budget is untouched.
        expectContractResponse(other.route, other.status, await send(other.route))
      },
    )
  })

  describe.runIf(runDbTests)('with a database', () => {
    it('session and account routes', async () => {
      await clearTestDatabase()
      const app = buildContractTestServer()
      const routes = apiRoutes.auth

      const anonymous = expectContractResponse(
        routes.sessionBootstrap,
        200,
        await app.inject({ method: 'GET', url: routes.sessionBootstrap.path }),
      )
      expect(anonymous.authenticated).toBe(false)

      const cookie = await startGuestSession(app)
      const bootstrap = expectContractResponse(
        routes.sessionBootstrap,
        200,
        await app.inject({
          method: 'GET',
          url: routes.sessionBootstrap.path,
          headers: { cookie },
        }),
      )
      expect(bootstrap.authenticated).toBe(true)

      // Account settings: validation, the email/password pair rule, success, then a taken email.
      expectContractResponse(
        routes.accountSettings,
        400,
        await app.inject({
          method: 'POST',
          url: routes.accountSettings.path,
          headers: { cookie },
          payload: { email: 'not-an-email', password: 'long secret' },
        }),
      )
      const pairRule = expectContractResponse(
        routes.accountSettings,
        400,
        await app.inject({
          method: 'POST',
          url: routes.accountSettings.path,
          headers: { cookie },
          payload: { email: 'pilot@example.com' },
        }),
      )
      expect(pairRule.details).toEqual([
        { message: 'email and password must be provided together' },
      ])
      const saved = await app.inject({
        method: 'POST',
        url: routes.accountSettings.path,
        headers: { cookie },
        payload: { display_name: 'Pilot', email: 'pilot@example.com', password: 'long secret' },
      })
      expectContractResponse(routes.accountSettings, 200, saved)
      // Saving credentials replaces the session (session rotation).
      const accountCookie = getSessionCookiePair(saved.headers['set-cookie'])
      const otherCookie = await startGuestSession(app)

      for (const route of [routes.login, routes.loginAlias]) {
        expectContractResponse(
          route,
          400,
          await app.inject({
            method: 'POST',
            url: route.path,
            payload: { email: 'not-an-email', password: '' },
          }),
        )
        expectContractResponse(
          route,
          401,
          await app.inject({
            method: 'POST',
            url: route.path,
            payload: { email: 'pilot@example.com', password: 'wrong' },
          }),
        )
        const login = expectContractResponse(
          route,
          200,
          await app.inject({
            method: 'POST',
            url: route.path,
            payload: { email: ' Pilot@Example.com ', password: 'long secret' },
          }),
        )
        expect(login.profile).toMatchObject({ auth_type: 'local', email: 'pilot@example.com' })
      }

      // Google sign-in.
      expectContractResponse(
        routes.googleSignIn,
        400,
        await app.inject({ method: 'POST', url: routes.googleSignIn.path, payload: {} }),
      )
      expectContractResponse(
        routes.googleSignIn,
        401,
        await app.inject({
          method: 'POST',
          url: routes.googleSignIn.path,
          payload: { id_token: 'bad' },
        }),
      )
      expectContractResponse(
        routes.googleSignIn,
        401,
        await app.inject({
          method: 'POST',
          url: routes.googleSignIn.path,
          payload: { id_token: 'unverified' },
        }),
      )
      expectContractResponse(
        routes.googleSignIn,
        200,
        await app.inject({
          method: 'POST',
          url: routes.googleSignIn.path,
          payload: { id_token: 'signin' },
        }),
      )

      expectContractResponse(
        routes.googleLink,
        400,
        await app.inject({
          method: 'POST',
          url: routes.googleLink.path,
          headers: { cookie: otherCookie },
          payload: { id_token: '' },
        }),
      )
      for (const idToken of ['bad', 'unverified']) {
        expectContractResponse(
          routes.googleLink,
          401,
          await app.inject({
            method: 'POST',
            url: routes.googleLink.path,
            headers: { cookie: otherCookie },
            payload: { id_token: idToken },
          }),
        )
      }
      const linked = expectContractResponse(
        routes.googleLink,
        200,
        await app.inject({
          method: 'POST',
          url: routes.googleLink.path,
          headers: { cookie: otherCookie },
          payload: { id_token: 'linker' },
        }),
      )
      expect(linked.profile.google_linked).toBe(true)
      expectContractResponse(
        routes.googleLink,
        409,
        await app.inject({
          method: 'POST',
          url: routes.googleLink.path,
          headers: { cookie: accountCookie },
          payload: { id_token: 'linker' },
        }),
      )

      expectContractResponse(
        routes.logout,
        200,
        await app.inject({
          method: 'POST',
          url: routes.logout.path,
          headers: { cookie: accountCookie },
        }),
      )
    })

    it('sign-in with Apple', async () => {
      await clearTestDatabase()
      const { appleSignIn, appleLink } = apiRoutes.auth
      const app = buildContractTestServer()
      const accountCookie = await startGuestSession(app)
      const sendAppleToken = (
        route: typeof appleSignIn | typeof appleLink,
        idToken: string,
        cookie = '',
      ) =>
        app.inject({
          method: 'POST',
          url: route.path,
          headers: { cookie },
          payload: { id_token: idToken },
        })
      expectContractResponse(appleSignIn, 400, await sendAppleToken(appleSignIn, ''))
      expectContractResponse(appleSignIn, 401, await sendAppleToken(appleSignIn, 'bad'))
      const appleSession = expectContractResponse(
        appleSignIn,
        200,
        await sendAppleToken(appleSignIn, 'signin'),
      )
      expect(appleSession.profile).toMatchObject({
        auth_type: 'apple',
        email: '',
        apple_linked: true,
        apple_linked_email: '',
      })
      expectContractResponse(appleLink, 400, await sendAppleToken(appleLink, '', accountCookie))
      expectContractResponse(appleLink, 401, await sendAppleToken(appleLink, 'bad', accountCookie))
      expectContractResponse(
        appleLink,
        409,
        await sendAppleToken(appleLink, 'signin', accountCookie),
      )
      const appleLinked = await sendAppleToken(appleLink, 'linker', accountCookie)
      expect(expectContractResponse(appleLink, 200, appleLinked).profile.apple_linked).toBe(true)
    })

    it('password reset and account deletion', async () => {
      await clearTestDatabase()
      const { requestPasswordReset, resetPassword, accountSettings, deleteAccount } = apiRoutes.auth
      const sender = new FakeEmail()
      const app = buildContractTestServer(undefined, { email: sender })
      const send = (
        route: RouteContract,
        payload: Record<string, unknown>,
        cookie = '',
        server = app,
      ) => server.inject({ method: 'POST', url: route.path, payload, headers: { cookie } })
      const email = 'reset@example.com'
      const password = 'long secret'
      const guest = await startGuestSession(app)
      expectContractResponse(
        accountSettings,
        200,
        await send(accountSettings, { email, password }, guest),
      )

      expectContractResponse(
        requestPasswordReset,
        503,
        await send(requestPasswordReset, { email }, '', buildContractTestServer()),
      )
      expectContractResponse(requestPasswordReset, 400, await send(requestPasswordReset, {}))
      expectContractResponse(requestPasswordReset, 200, await send(requestPasswordReset, { email }))
      await vi.waitFor(() => expect(sender.sent).toHaveLength(1))
      const token = sender.sent[0].text.match(/#token=(\S+)/)?.[1]

      expectContractResponse(resetPassword, 400, await send(resetPassword, {}))
      expectContractResponse(
        resetPassword,
        400,
        await send(resetPassword, { token: 'x', password }),
      )
      const reset = await send(resetPassword, { token, password })
      expectContractResponse(resetPassword, 200, reset)
      const cookie = getSessionCookiePair(reset.headers['set-cookie'])

      expectContractResponse(deleteAccount, 400, await send(deleteAccount, { password: 1 }, cookie))
      expectContractResponse(deleteAccount, 401, await send(deleteAccount, {}, cookie))
      const linked = await send(apiRoutes.auth.appleLink, { id_token: 'deleted' }, cookie)
      const appleCookie = getSessionCookiePair(linked.headers['set-cookie'])
      expectContractResponse(
        deleteAccount,
        401,
        await send(deleteAccount, { password, apple_authorization_code: 'old' }, appleCookie),
      )
      expectContractResponse(
        deleteAccount,
        200,
        await send(deleteAccount, { password }, appleCookie),
      )
    })

    it('account settings answer 401 for a password change without the current password', async () => {
      await clearTestDatabase()
      const app = buildContractTestServer()
      const route = apiRoutes.auth.accountSettings
      const save = async (cookie: string, password: string) =>
        app.inject({
          method: 'POST',
          url: route.path,
          headers: { cookie },
          payload: { email: 'pilot@example.com', password },
        })

      const saved = await save(await startGuestSession(app), 'long secret')
      expectContractResponse(route, 200, saved)
      const cookie = getSessionCookiePair(saved.headers['set-cookie'])
      expectContractResponse(route, 401, await save(cookie, 'another secret'))
    })

    it('account settings answer 409 email_already_used for a taken email', async () => {
      await clearTestDatabase()
      const app = buildContractTestServer()
      const route = apiRoutes.auth.accountSettings
      const save = async (cookie: string) =>
        app.inject({
          method: 'POST',
          url: route.path,
          headers: { cookie },
          payload: { email: 'taken@example.com', password: 'long secret' },
        })

      expectContractResponse(route, 200, await save(await startGuestSession(app)))
      expectContractResponse(route, 409, await save(await startGuestSession(app)))
    })

    it('the links answer 409 email_already_used for a taken email', async () => {
      await clearTestDatabase()
      const app = buildContractTestServer()

      // The accounts of token `taken` have the email `taken@example.com`.
      expectContractResponse(
        apiRoutes.auth.accountSettings,
        200,
        await app.inject({
          method: 'POST',
          url: apiRoutes.auth.accountSettings.path,
          headers: { cookie: await startGuestSession(app) },
          payload: { email: 'taken@example.com', password: 'long secret' },
        }),
      )
      const response = await app.inject({
        method: 'POST',
        url: apiRoutes.auth.googleLink.path,
        headers: { cookie: await startGuestSession(app) },
        payload: { id_token: 'taken' },
      })
      expectContractResponse(apiRoutes.auth.googleLink, 409, response)

      const appleResponse = await app.inject({
        method: 'POST',
        url: apiRoutes.auth.appleLink.path,
        headers: { cookie: await startGuestSession(app) },
        payload: { id_token: 'taken' },
      })
      expectContractResponse(apiRoutes.auth.appleLink, 409, appleResponse)
    })

    it('station routes', async () => {
      await clearTestDatabase()
      const clock = createTestClock()
      const app = buildContractTestServer(clock)
      const routes = apiRoutes.station
      const cookie = await startGuestSession(app)

      expectContractResponse(
        routes.getStation,
        200,
        await app.inject({ method: 'GET', url: routes.getStation.path, headers: { cookie } }),
      )

      const build = (payload: Record<string, unknown>, idempotencyKey?: string) =>
        app.inject({
          method: 'POST',
          url: routes.createBuilding.path,
          headers: { cookie, ...idempotencyHeader(idempotencyKey) },
          payload,
        })
      const refusal = async (payload: Record<string, unknown>) =>
        expectContractResponse(routes.createBuilding, 409, await build(payload))
      expectContractResponse(
        routes.createBuilding,
        400,
        await build({ building_type: '', slot_index: 0 }),
      )
      const unsupported = expectContractResponse(
        routes.createBuilding,
        400,
        await build({ building_type: 'warp_gate', slot_index: 1 }),
      )
      expect(unsupported).toEqual({ error: 'unsupported_building_type' })
      // The starting kit pays for life support only.
      expect(await refusal({ building_type: 'fusion_reactor', slot_index: 1 })).toEqual({
        error: 'insufficient_resources',
      })
      expect(await refusal({ building_type: 'refinery', slot_index: 1 })).toEqual({
        error: 'prerequisite_not_met',
      })
      const built = expectContractResponse(
        routes.createBuilding,
        200,
        await build({ building_type: 'life_support', slot_index: 1 }, 'build-key'),
      )
      expect(await refusal({ building_type: 'storage', slot_index: 1 })).toEqual({
        error: 'slot_occupied',
      })
      expect(await refusal({ building_type: 'life_support', slot_index: 2 })).toEqual({
        error: 'building_type_already_exists',
      })
      expect(await refusal({ building_type: 'radiators', slot_index: 2 })).toEqual({
        error: 'construction_queue_full',
      })
      const reusedKey = expectContractResponse(
        routes.createBuilding,
        422,
        await build({ building_type: 'assembler', slot_index: 3 }, 'build-key'),
      )
      expect(reusedKey).toEqual({ error: 'idempotency_key_reused' })
      const buildingId = built.buildings[0]?.id
      if (!buildingId) {
        throw new Error('expected the built building in the snapshot')
      }
      const update = (id: string, payload: Record<string, unknown>, idempotencyKey?: string) =>
        app.inject({
          method: 'PATCH',
          url: fillPath(routes.updateBuilding, { buildingId: id }),
          headers: { cookie, ...idempotencyHeader(idempotencyKey) },
          payload,
        })
      const upgradeRefusal = async (id: string) =>
        expectContractResponse(routes.updateBuilding, 409, await update(id, { action: 'upgrade' }))
      expect(await upgradeRefusal(buildingId)).toEqual({ error: 'building_under_construction' })
      // The construction finishes before the upgrades below.
      clock.advance(10 * 60_000)
      expectContractResponse(
        routes.updateBuilding,
        400,
        await update(buildingId, { action: 'downgrade' }),
      )
      expectContractResponse(
        routes.updateBuilding,
        404,
        await update(unknownUuid, { action: 'upgrade' }),
      )
      // What the build left does not pay for level 2 of life support.
      expect(
        expectContractResponse(
          routes.updateBuilding,
          409,
          await update(buildingId, { action: 'upgrade' }),
        ),
      ).toEqual({ error: 'insufficient_resources' })
      await setStationInventory(built.id, { ...TEST_UPGRADE_FUNDS, water: 1_000 })
      const upgrading = expectContractResponse(
        routes.updateBuilding,
        200,
        await update(buildingId, { action: 'upgrade' }),
      )
      expect(upgrading.buildings[0]?.status).toBe('upgrading')
      expect(await upgradeRefusal(buildingId)).toEqual({ error: 'building_already_upgrading' })
      // Scanner and Survey at its max_level; the assembler without the refinery it requires; idle
      // storage while life support upgrades.
      const scannerId = await insertBuilding(built.id, 'scanner_survey', 4, 8)
      const refineryId = await insertBuilding(built.id, 'refinery', 7)
      const assemblerId = await insertBuilding(built.id, 'assembler', 5)
      const storageId = await insertBuilding(built.id, 'storage', 6)
      // The radiators that the refinery requires, so that only the gate refuses it.
      await insertBuilding(built.id, 'radiators', 8)
      expect(await upgradeRefusal(scannerId)).toEqual({ error: 'max_level_reached' })
      expect(await upgradeRefusal(refineryId)).toEqual({ error: 'life_support_level_too_low' })
      expect(await upgradeRefusal(assemblerId)).toEqual({ error: 'prerequisite_not_met' })
      expect(await upgradeRefusal(storageId)).toEqual({ error: 'construction_queue_full' })
      expect(
        expectContractResponse(
          routes.updateBuilding,
          409,
          await update(storageId, { action: 'cancel' }),
        ),
      ).toEqual({ error: 'construction_not_running' })
      const cancelled = expectContractResponse(
        routes.updateBuilding,
        200,
        await update(buildingId, { action: 'cancel' }),
      )
      expect(cancelled.buildings.find(({ id }) => id === buildingId)?.status).toBe('idle')
      // The key of the build, sent with another route.
      expectContractResponse(
        routes.updateBuilding,
        422,
        await update(buildingId, { action: 'upgrade' }, 'build-key'),
      )

      const discard = (payload: Record<string, unknown>, idempotencyKey?: string) =>
        app.inject({
          method: 'POST',
          url: routes.discardGoods.path,
          headers: { cookie, ...idempotencyHeader(idempotencyKey) },
          payload,
        })
      const water = { resource_key: 'water', amount: 5 }
      expectContractResponse(routes.discardGoods, 200, await discard(water))
      expectContractResponse(routes.discardGoods, 400, await discard({ ...water, amount: 0 }))
      expect(
        expectContractResponse(
          routes.discardGoods,
          409,
          await discard({ resource_key: 'rig_kits', amount: 1 }),
        ),
      ).toEqual({ error: 'insufficient_inventory' })
      expectContractResponse(routes.discardGoods, 422, await discard(water, 'build-key'))

      const setCourse = (payload: Record<string, unknown>, idempotencyKey?: string) =>
        app.inject({
          method: 'PUT',
          url: routes.setCourse.path,
          headers: { cookie, ...idempotencyHeader(idempotencyKey) },
          payload,
        })
      const target = { x: 5_000, y: 8_000 }
      expect(expectContractResponse(routes.setCourse, 409, await setCourse(target))).toEqual({
        error: 'thrusters_required',
      })
      await insertBuilding(built.id, 'station_thrusters', 10)
      expectContractResponse(routes.setCourse, 200, await setCourse(target))
      expectContractResponse(routes.setCourse, 400, await setCourse({ x: 1 }))
      expectContractResponse(routes.setCourse, 422, await setCourse(target, 'build-key'))

      // A player whose station is gone.
      await db.delete(stations)
      expectContractResponse(routes.setCourse, 404, await setCourse(target))
      expectContractResponse(routes.discardGoods, 404, await discard(water))
      expectContractResponse(
        routes.getStation,
        404,
        await app.inject({ method: 'GET', url: routes.getStation.path, headers: { cookie } }),
      )
      expectContractResponse(
        routes.createBuilding,
        404,
        await build({ building_type: 'storage', slot_index: 2 }),
      )
      expectContractResponse(
        routes.updateBuilding,
        404,
        await update(buildingId, { action: 'upgrade' }),
      )
    })

    it('production routes', async () => {
      await clearTestDatabase()
      const app = buildContractTestServer()
      const routes = apiRoutes.production
      const cookie = await startGuestSession(app)
      // Built buildings are placed directly: the build route charges a cost the starting kit
      // cannot pay for these.
      const stationId = await readTestStationId(app, cookie)
      await insertBuilding(stationId, 'storage', 1)
      const refineryId = await insertBuilding(stationId, 'refinery', 2)
      await pool.query(
        `insert into station_buildings
           (station_id, slot_index, building_type, level, status, upgrade_started_at, finish_at)
         values ($1, 3, 'assembler', 0, 'constructing', $2, $3)`,
        [
          stationId,
          TEST_CLOCK_START.toISOString(),
          new Date(TEST_CLOCK_START.getTime() + 3_600_000).toISOString(),
        ],
      )
      const station = expectContractResponse(
        apiRoutes.station.getStation,
        200,
        await app.inject({
          method: 'GET',
          url: apiRoutes.station.getStation.path,
          headers: { cookie },
        }),
      )
      const assemblerId = station.buildings.find(
        (building) => building.building_type === 'assembler',
      )?.id
      if (!assemblerId) {
        throw new Error('expected the assembler in the snapshot')
      }

      const start = (
        buildingId: string,
        payload: Record<string, unknown>,
        idempotencyKey?: string,
      ) =>
        app.inject({
          method: 'PUT',
          url: fillPath(routes.startProduction, { buildingId }),
          headers: { cookie, ...idempotencyHeader(idempotencyKey) },
          payload,
        })
      const stop = (buildingId: string, idempotencyKey?: string) =>
        app.inject({
          method: 'DELETE',
          url: fillPath(routes.stopProduction, { buildingId }),
          headers: { cookie, ...idempotencyHeader(idempotencyKey) },
        })
      const continuous = (blueprintId: string) => ({
        blueprint_id: blueprintId,
        mode: 'continuous',
      })

      expectContractResponse(
        routes.startProduction,
        400,
        await start(refineryId, { mode: 'batch' }),
      )
      expect(
        expectContractResponse(
          routes.startProduction,
          400,
          await start(refineryId, {
            blueprint_id: 'refine_metal_plates',
            mode: 'batch',
            batch_count: testGameCatalog.config.blueprints.global_rules.max_batch_cycles + 1,
          }),
        ),
      ).toEqual({ error: 'invalid_batch_count' })
      expectContractResponse(
        routes.startProduction,
        404,
        await start(unknownUuid, continuous('refine_metal_plates')),
      )
      expect(
        expectContractResponse(
          routes.startProduction,
          404,
          await start(refineryId, continuous('refine_gold')),
        ),
      ).toEqual({ error: 'blueprint_not_found' })
      for (const [buildingId, blueprintId, code] of [
        [refineryId, 'assemble_rig_kits', 'blueprint_not_runnable_in_building'],
        [assemblerId, 'assemble_rig_kits', 'building_under_construction'],
        [refineryId, 'refine_coolant_cells', 'building_level_too_low'],
      ] as const) {
        expect(
          expectContractResponse(
            routes.startProduction,
            409,
            await start(buildingId, continuous(blueprintId)),
          ),
        ).toEqual({ error: code })
      }
      const started = expectContractResponse(
        routes.startProduction,
        200,
        await start(refineryId, continuous('refine_metal_plates'), 'production-key'),
      )
      expect(
        started.buildings.find((building) => building.id === refineryId)?.factory_job?.status,
      ).toBe('running')
      expectContractResponse(
        routes.startProduction,
        422,
        await start(refineryId, continuous('refine_wire_spools'), 'production-key'),
      )
      expect(
        expectContractResponse(
          routes.startProduction,
          409,
          await start(refineryId, continuous('refine_wire_spools')),
        ),
      ).toEqual({ error: 'factory_job_active' })

      expectContractResponse(routes.stopProduction, 400, await stop(refineryId, ' bad key'))
      expectContractResponse(routes.stopProduction, 404, await stop(unknownUuid))
      const stopped = expectContractResponse(routes.stopProduction, 200, await stop(refineryId))
      expect(
        stopped.buildings.find((building) => building.id === refineryId)?.factory_job,
      ).toBeNull()
      expect(expectContractResponse(routes.stopProduction, 404, await stop(refineryId))).toEqual({
        error: 'factory_job_not_found',
      })
      expectContractResponse(routes.stopProduction, 422, await stop(refineryId, 'production-key'))

      // A player whose station is gone.
      await db.delete(stations)
      expectContractResponse(
        routes.startProduction,
        404,
        await start(refineryId, continuous('refine_metal_plates')),
      )
      expectContractResponse(routes.stopProduction, 404, await stop(refineryId))
    })

    it('map routes', async () => {
      await clearTestDatabaseWithIssuingHubs()
      const app = buildContractTestServer()
      const routes = apiRoutes.map
      const cookie = await startGuestSession(app)
      const station = expectContractResponse(
        apiRoutes.station.getStation,
        200,
        await app.inject({
          method: 'GET',
          url: apiRoutes.station.getStation.path,
          headers: { cookie },
        }),
      )
      const scannedId = await insertAsteroid(station.x + 100, station.y + 200)
      await insertAsteroid(station.x + 300, station.y + 400)
      const farId = await insertAsteroid(station.x + 5_000, station.y)

      const scan = (id: string) =>
        app.inject({
          method: 'POST',
          url: fillPath(routes.scanAsteroid, { id }),
          headers: { cookie },
        })
      expectContractResponse(routes.scanAsteroid, 400, await scan('not-a-uuid'))
      expect(expectContractResponse(routes.scanAsteroid, 409, await scan(scannedId))).toEqual({
        error: 'scanner_required',
      })
      await placeBuilding(app, cookie, 'scanner_survey', 1)
      expectContractResponse(routes.scanAsteroid, 404, await scan(unknownUuid))
      expect(expectContractResponse(routes.scanAsteroid, 409, await scan(farId))).toEqual({
        error: 'out_of_range',
      })
      expectContractResponse(routes.scanAsteroid, 200, await scan(scannedId))

      const profile = (id: string) =>
        app.inject({
          method: 'GET',
          url: fillPath(routes.getStationProfile, { id }),
          headers: { cookie },
        })
      expectContractResponse(routes.getStationProfile, 200, await profile(station.id))
      expectContractResponse(routes.getStationProfile, 400, await profile('not-a-uuid'))
      expectContractResponse(routes.getStationProfile, 404, await profile(unknownUuid))

      const map = expectContractResponse(
        routes.getMap,
        200,
        await app.inject({ method: 'GET', url: routes.getMap.path, headers: { cookie } }),
      )
      expect(map.asteroids.map((row) => row.is_scanned).sort()).toEqual([false, false, true])
      expect(map.scan_area).toMatchObject({ x: station.x, y: station.y })

      expectContractResponse(
        routes.getMapShips,
        200,
        await app.inject({ method: 'GET', url: routes.getMapShips.path, headers: { cookie } }),
      )
      expectContractResponse(
        routes.getMapShips,
        400,
        await app.inject({
          method: 'GET',
          url: `${routes.getMapShips.path}?since=yesterday`,
          headers: { cookie },
        }),
      )

      const boxedMap = expectContractResponse(
        routes.getMap,
        200,
        await app.inject({
          method: 'GET',
          url: `${routes.getMap.path}?bbox=${station.x},${station.y},${station.x + 200},${station.y + 200}`,
          headers: { cookie },
        }),
      )
      expect(boxedMap.stations.map((row) => row.id)).toEqual([station.id])
      expect(boxedMap.asteroids).toHaveLength(3)
      expectContractResponse(
        routes.getMap,
        400,
        await app.inject({
          method: 'GET',
          url: `${routes.getMap.path}?bbox=200,0,0,200`,
          headers: { cookie },
        }),
      )

      await db.delete(stations)
      expect(expectContractResponse(routes.scanAsteroid, 404, await scan(scannedId))).toEqual({
        error: 'station_not_found',
      })
    })

    it('mining routes', async () => {
      await clearTestDatabase()
      const app = buildContractTestServer()
      const routes = apiRoutes.mining
      const cookie = await startGuestSession(app)
      const asteroidId = await insertAsteroid(50, 80)

      const start = (payload: Record<string, unknown>, idempotencyKey?: string) =>
        app.inject({
          method: 'POST',
          url: routes.startOperation.path,
          headers: { cookie, ...idempotencyHeader(idempotencyKey) },
          payload,
        })
      const recall = (
        operationId: string,
        payload: Record<string, unknown>,
        idempotencyKey?: string,
      ) =>
        app.inject({
          method: 'PATCH',
          url: fillPath(routes.recallOperation, { operationId }),
          headers: { cookie, ...idempotencyHeader(idempotencyKey) },
          payload,
        })

      expectContractResponse(routes.startOperation, 400, await start({ asteroid_id: 'x' }))
      const stationId = await readTestStationId(app, cookie)
      await recordScan(stationId, asteroidId)
      // No mining docks yet, so the station has no rig.
      expectContractResponse(routes.startOperation, 409, await start({ asteroid_id: asteroidId }))

      await placeBuilding(app, cookie, 'mining_docks', 1)
      // No storage yet, so the starting kit is over capacity.
      expect(
        expectContractResponse(
          routes.startOperation,
          409,
          await start({ asteroid_id: asteroidId }),
        ),
      ).toEqual({ error: 'storage_full' })
      await placeBuilding(app, cookie, 'storage', 2)
      // No reactor yet, so the station generates no power for the docks.
      expect(
        expectContractResponse(
          routes.startOperation,
          409,
          await start({ asteroid_id: asteroidId }),
        ),
      ).toEqual({ error: 'insufficient_power' })
      await placeBuilding(app, cookie, 'fusion_reactor', 3)
      expectContractResponse(routes.startOperation, 404, await start({ asteroid_id: unknownUuid }))
      // The player has not scanned this asteroid.
      const unscannedAsteroidId = await insertAsteroid(70, 100)
      expect(
        expectContractResponse(
          routes.startOperation,
          409,
          await start({ asteroid_id: unscannedAsteroidId }),
        ),
      ).toEqual({ error: 'scan_required' })
      const exhaustedAsteroidId = await insertAsteroid(60, 90)
      await recordScan(stationId, exhaustedAsteroidId)
      await db
        .update(asteroid)
        .set({ remainingUnits: 0, isDepleted: true })
        .where(eq(asteroid.id, exhaustedAsteroidId))
      const exhausted = expectContractResponse(
        routes.startOperation,
        409,
        await start({ asteroid_id: exhaustedAsteroidId }),
      )
      expect(exhausted).toEqual({ error: 'asteroid_exhausted' })
      const started = expectContractResponse(
        routes.startOperation,
        200,
        await start({ asteroid_id: asteroidId }, 'launch-key'),
      )
      expectContractResponse(
        routes.startOperation,
        422,
        await start({ asteroid_id: unknownUuid }, 'launch-key'),
      )
      const setDocksLevel = (level: number) =>
        db
          .update(stationBuildings)
          .set({ level })
          .where(
            and(
              eq(stationBuildings.stationId, stationId),
              eq(stationBuildings.buildingType, 'mining_docks'),
            ),
          )
      // Docks at level 3 have a second rig, which may not join the first one.
      await setDocksLevel(3)
      expect(
        expectContractResponse(
          routes.startOperation,
          409,
          await start({ asteroid_id: asteroidId }),
        ),
      ).toEqual({ error: 'asteroid_has_rig' })
      await setDocksLevel(1)
      const operationId = started.active_mining_operations[0]?.id
      if (!operationId) {
        throw new Error('expected the started operation in the snapshot')
      }

      // Both inputs are invalid: the issues of both are reported, path parameter first.
      const invalid = expectContractResponse(
        routes.recallOperation,
        400,
        await recall('not-a-uuid', { action: 'abort' }),
      )
      expect(invalid.details.map((detail) => detail.path)).toEqual([['operationId'], ['action']])
      expectContractResponse(
        routes.recallOperation,
        422,
        await recall(operationId, { action: 'recall' }, 'launch-key'),
      )
      expectContractResponse(
        routes.recallOperation,
        404,
        await recall(unknownUuid, { action: 'recall' }),
      )

      // Move the departure out of the immediate-recall window, so the rig turns back in flight.
      // The server's test clock stands at TEST_CLOCK_START.
      const nowMs = TEST_CLOCK_START.getTime()
      const departedAt = new Date(nowMs - IMMEDIATE_OUTBOUND_RECALL_WINDOW_MS - 5_000)
      const arrivesAt = new Date(nowMs + 60_000)
      await db
        .update(miningOperations)
        .set({ phaseStartedAt: departedAt, phaseFinishAt: arrivesAt })
        .where(eq(miningOperations.id, operationId))

      const recalled = expectContractResponse(
        routes.recallOperation,
        200,
        await recall(operationId, { action: 'recall' }),
      )
      expect(recalled.active_mining_operations[0]?.status).toBe('returning')
      expectContractResponse(
        routes.recallOperation,
        409,
        await recall(operationId, { action: 'recall' }),
      )

      // A player whose station is gone.
      await db.delete(stations)
      const noStation = expectContractResponse(
        routes.startOperation,
        404,
        await start({ asteroid_id: asteroidId }),
      )
      expect(noStation).toEqual({ error: 'station_not_found' })
      expectContractResponse(
        routes.recallOperation,
        404,
        await recall(operationId, { action: 'recall' }),
      )
    })

    it('queue routes', async () => {
      await clearTestDatabase()
      const app = buildContractTestServer()
      const { station: stationRoutes, mining: miningRoutes } = apiRoutes
      const cookie = await startGuestSession(app)
      const stationId = await readTestStationId(app, cookie)
      await setStationInventory(stationId, {
        metals: 2_000,
        conductors: 2_000,
        water: 1_000,
      })
      const send = (
        route: RouteContract,
        params: Record<string, string>,
        payload?: Record<string, unknown>,
        idempotencyKey?: string,
      ) =>
        app.inject({
          method: route.method,
          url: fillPath(route, params),
          headers: { cookie, ...idempotencyHeader(idempotencyKey) },
          ...(payload && { payload }),
        })
      const build = (buildingType: string, slotIndex: number) =>
        send(
          stationRoutes.createBuilding,
          {},
          {
            building_type: buildingType,
            slot_index: slotIndex,
            queue: true,
          },
        )
      await placeBuilding(app, cookie, 'mining_docks', 1)
      await placeBuilding(app, cookie, 'storage', 2, 10)
      await placeBuilding(app, cookie, 'fusion_reactor', 3, 2)
      const built = expectContractResponse(
        stationRoutes.createBuilding,
        200,
        await build('life_support', 4),
      )
      const lifeSupport = { buildingId: built.buildings[3]?.id ?? '' }
      const upgrade = () =>
        send(stationRoutes.updateBuilding, lifeSupport, { action: 'upgrade', queue: true })
      expect(
        expectContractResponse(stationRoutes.createBuilding, 409, await build('scanner_survey', 5)),
      ).toEqual({ error: 'vip_required' })
      const storage = { buildingId: built.buildings[1]?.id ?? '' }
      expect(
        expectContractResponse(
          stationRoutes.updateBuilding,
          409,
          await send(stationRoutes.updateBuilding, storage, { action: 'upgrade', queue: true }),
        ),
      ).toEqual({ error: 'vip_required' })
      const [first, second] = [await insertAsteroid(50, 80), await insertAsteroid(60, 90)]
      await recordScan(stationId, first)
      await recordScan(stationId, second)
      const start = (asteroidId: string) =>
        send(miningRoutes.startOperation, {}, { asteroid_id: asteroidId, queue: true })
      expectContractResponse(miningRoutes.startOperation, 200, await start(first))
      expect(expectContractResponse(miningRoutes.startOperation, 409, await start(second))).toEqual(
        { error: 'vip_required' },
      )

      await db.update(stations).set({ vipUntil: new Date(TEST_CLOCK_START.getTime() + 60_000) })
      const queuedTrip = expectContractResponse(
        miningRoutes.startOperation,
        200,
        await start(second),
      )
      expect(queuedTrip.mining_queue).toMatchObject({
        capacity: 1,
        trips: [{ position: 1, asteroid_id: second }],
      })
      const trip = { tripId: queuedTrip.mining_queue.trips[0]?.id ?? '' }
      const cancelTrip = (params: { tripId: string }, idempotencyKey?: string) =>
        send(miningRoutes.cancelWaitingTrip, params, undefined, idempotencyKey)
      expectContractResponse(
        miningRoutes.cancelWaitingTrip,
        200,
        await cancelTrip(trip, 'cancel-trip'),
      )
      expectContractResponse(
        miningRoutes.cancelWaitingTrip,
        422,
        await cancelTrip({ tripId: unknownUuid }, 'cancel-trip'),
      )
      expectContractResponse(miningRoutes.cancelWaitingTrip, 400, await cancelTrip({ tripId: 'x' }))
      expect(
        expectContractResponse(miningRoutes.cancelWaitingTrip, 404, await cancelTrip(trip)),
      ).toEqual({ error: 'queue_item_not_found' })

      expectContractResponse(stationRoutes.updateBuilding, 200, await upgrade())
      const queued = expectContractResponse(stationRoutes.updateBuilding, 200, await upgrade())
      expect(
        queued.construction_queue.jobs.map(({ position, level }) => [position, level]),
      ).toEqual([
        [1, 2],
        [2, 3],
      ])
      expect(
        expectContractResponse(
          stationRoutes.updateBuilding,
          409,
          await send(stationRoutes.updateBuilding, lifeSupport, { action: 'cancel' }),
        ),
      ).toEqual({ error: 'needed_by_queue' })
      const [level2, level3] = queued.construction_queue.jobs.map(({ id }) => ({ jobId: id }))
      const cancelJob = (params: { jobId: string } | undefined, idempotencyKey?: string) =>
        send(stationRoutes.cancelWaitingBuild, params ?? {}, undefined, idempotencyKey)
      expectContractResponse(stationRoutes.cancelWaitingBuild, 409, await cancelJob(level2))
      expectContractResponse(
        stationRoutes.cancelWaitingBuild,
        200,
        await cancelJob(level3, 'cancel-job'),
      )
      expectContractResponse(
        stationRoutes.cancelWaitingBuild,
        422,
        await cancelJob(level2, 'cancel-job'),
      )
      expectContractResponse(stationRoutes.cancelWaitingBuild, 400, await cancelJob({ jobId: 'x' }))
      expect(
        expectContractResponse(stationRoutes.cancelWaitingBuild, 404, await cancelJob(level3)),
      ).toEqual({ error: 'queue_item_not_found' })

      await db.delete(stations)
      expect(
        expectContractResponse(stationRoutes.cancelWaitingBuild, 404, await cancelJob(level2)),
      ).toEqual({ error: 'station_not_found' })
      expect(
        expectContractResponse(miningRoutes.cancelWaitingTrip, 404, await cancelTrip(trip)),
      ).toEqual({ error: 'station_not_found' })
    })

    it('journal routes', async () => {
      await clearTestDatabase()
      const app = buildContractTestServer()
      const route = apiRoutes.journal.listEvents
      const cookie = await startGuestSession(app)
      const bootstrap = expectContractResponse(
        apiRoutes.auth.sessionBootstrap,
        200,
        await app.inject({
          method: 'GET',
          url: apiRoutes.auth.sessionBootstrap.path,
          headers: { cookie },
        }),
      )
      if (!bootstrap.authenticated) {
        throw new Error('expected an authenticated session')
      }
      const [station] = await db
        .select({ id: stations.id })
        .from(stations)
        .where(eq(stations.playerId, bootstrap.profile.id))
      if (!station) {
        throw new Error('expected the guest station')
      }

      const baseMs = TEST_CLOCK_START.getTime() - 60_000
      await db.insert(playerJournalEntries).values(
        Array.from({ length: 21 }, (_, index) => ({
          playerId: bootstrap.profile.id,
          stationId: station.id,
          eventType: 'station.building.upgrade.finalize.v1',
          importance: 'info' as const,
          description: `Entry ${index}`,
          occurredAt: new Date(baseMs + index * 1_000),
        })),
      )

      const list = (query: string) =>
        app.inject({ method: 'GET', url: `${route.path}${query}`, headers: { cookie } })
      const firstPage = expectContractResponse(route, 200, await list('?importance=info'))
      expect(firstPage.next_cursor).not.toBeNull()
      const lastPage = expectContractResponse(
        route,
        200,
        await list(`?cursor=${encodeURIComponent(firstPage.next_cursor ?? '')}`),
      )
      expect(lastPage.next_cursor).toBeNull()

      const badFilter = expectContractResponse(route, 400, await list('?importance=urgent'))
      expect(badFilter.details[0]?.path).toEqual(['importance', 0])
      const badCursor = expectContractResponse(route, 400, await list('?cursor=not-a-cursor'))
      expect(badCursor.details).toEqual([
        { code: 'custom', path: ['cursor'], message: 'Invalid journal cursor' },
      ])
    })

    it('away summary routes', async () => {
      await clearTestDatabase()
      const clock = createTestClock()
      const app = buildContractTestServer(clock)
      const routes = apiRoutes.journal
      const cookie = await startGuestSession(app)
      const read = () =>
        app.inject({ method: 'GET', url: routes.awaySummary.path, headers: { cookie } })
      const markSeen = (payload: unknown) =>
        app.inject({
          method: 'POST',
          url: routes.awaySummarySeen.path,
          headers: { cookie },
          payload: payload as Record<string, unknown>,
        })

      // The first request records the last connection; none waits yet.
      expect(expectContractResponse(routes.awaySummary, 200, await read())).toEqual({
        summary: null,
      })
      clock.advance(2 * 3_600_000)
      const waiting = expectContractResponse(routes.awaySummary, 200, await read())
      expect(waiting.summary?.since).toBe(TEST_CLOCK_START.toISOString())

      const badSince = expectContractResponse(
        routes.awaySummarySeen,
        400,
        await markSeen({ since: 'not-a-date' }),
      )
      expect(badSince.details[0]?.path).toEqual(['since'])
      const seen = expectContractResponse(
        routes.awaySummarySeen,
        200,
        await markSeen({ since: TEST_CLOCK_START.toISOString() }),
      )
      expect(seen).toEqual({ cleared: true })
    })

    it('records that the player is there', async () => {
      const app = buildContractTestServer()
      const route = apiRoutes.presence.record
      const cookie = await startGuestSession(app)

      const response = await app.inject({
        method: 'POST',
        url: route.path,
        headers: { cookie },
      })

      expect(expectContractResponse(route, 200, response)).toEqual({})
    })

    it('wallet routes', async () => {
      await clearTestDatabase()
      const app = buildContractTestServer()
      const routes = apiRoutes.wallet
      const cookie = await startGuestSession(app)
      const get = (url: string) => app.inject({ method: 'GET', url, headers: { cookie } })

      const wallet = expectContractResponse(routes.getWallet, 200, await get(routes.getWallet.path))
      expect(wallet).toEqual({
        balance_credits: testGameCatalog.config.newStation.starting_credits,
        in_transit_credits: 0,
      })

      // More grants than one page holds, so that the first page has a next cursor.
      const services = createTestServices()
      await db.transaction(async (tx) => {
        const treasuryId = await services.ledger.findTreasuryAccountId(tx)
        const [walletRow] = await tx
          .select({ id: accounts.id })
          .from(accounts)
          .where(eq(accounts.kind, 'wallet'))
        for (let index = 0; index < WALLET_ENTRIES_PAGE_SIZE; index += 1) {
          await services.ledger.post(tx, {
            effectiveAt: TEST_CLOCK_START,
            movements: [
              {
                kind: 'starting_grant',
                fromAccountId: treasuryId ?? '',
                toAccountId: walletRow?.id ?? '',
                amount: 1,
              },
            ],
          })
        }
      })
      const firstPage = expectContractResponse(
        routes.listEntries,
        200,
        await get(routes.listEntries.path),
      )
      expect(firstPage.entries).toHaveLength(WALLET_ENTRIES_PAGE_SIZE)
      const lastPage = expectContractResponse(
        routes.listEntries,
        200,
        await get(
          `${routes.listEntries.path}?cursor=${encodeURIComponent(firstPage.next_cursor ?? '')}`,
        ),
      )
      expect(lastPage).toMatchObject({ entries: [{ kind: 'starting_grant' }], next_cursor: null })

      const badCursor = expectContractResponse(
        routes.listEntries,
        400,
        await get(`${routes.listEntries.path}?cursor=not-a-cursor`),
      )
      expect(badCursor.details).toEqual([
        { code: 'custom', path: ['cursor'], message: 'Invalid wallet entries cursor' },
      ])

      // A player created before the ledger existed has no wallet.
      await pool.query('truncate table ledger_entries, accounts')
      expect(
        expectContractResponse(routes.getWallet, 404, await get(routes.getWallet.path)),
      ).toEqual({ error: 'wallet_not_found' })
      expectContractResponse(routes.listEntries, 404, await get(routes.listEntries.path))
    })

    it('hub routes', async () => {
      await clearTestDatabase()
      await bootstrapTestHubs()
      const app = buildContractTestServer()
      const route = apiRoutes.hub.listHubs
      const cookie = await startGuestSession(app)

      const body = expectContractResponse(
        route,
        200,
        await app.inject({ method: 'GET', url: route.path, headers: { cookie } }),
      )
      expect(body.hubs.map((hub) => hub.id)).toEqual(
        testGameCatalog.config.hubs.hubs.map((hub) => hub.id),
      )
      expect(body.hubs.every((hub) => hub.distance_units !== null)).toBe(true)

      const history = apiRoutes.hub.getPriceHistory
      const getHistory = (hubId: string, resource: string, query = '') =>
        app.inject({
          method: 'GET',
          url: `${fillPath(history, { hubId, resource })}${query}`,
          headers: { cookie },
        })
      const points = expectContractResponse(
        history,
        200,
        await getHistory('ares_depot', 'water', '?range=7d'),
      )
      expect(points).toMatchObject({ hub_id: 'ares_depot', resource_id: 'water', range: '7d' })
      expectContractResponse(history, 400, await getHistory('ares_depot', 'water', '?range=1y'))
      expectContractResponse(history, 404, await getHistory('no_such_hub', 'water'))
      expectContractResponse(history, 409, await getHistory('ares_depot', 'no_such_resource'))
    })

    it('trade routes', async () => {
      await clearTestDatabase()
      await bootstrapTestHubs()
      const app = buildContractTestServer()
      const { createQuote } = apiRoutes.hub
      const { commitTrip, listTrips } = apiRoutes.trade
      const hubId = 'ares_depot'
      const cargo = testGameConfig.tradeDock.freighter.cargoUnits
      const trader = await joinTrader(app, { inventory: { metals: cargo - 1 } })
      const sell = (quantity: number, limit = 0) => ({
        resource_id: 'metals',
        side: 'sale' as const,
        quantity,
        limit_total_credits: limit,
      })
      const buy = (resourceId: string, quantity: number) => ({
        resource_id: resourceId,
        side: 'purchase' as const,
        quantity,
        limit_total_credits: 1_000_000_000,
      })
      const quoteAt = (cookie: string, hub: string, lines: unknown) =>
        app.inject({
          method: 'POST',
          url: fillPath(createQuote, { hubId: hub }),
          headers: { cookie },
          payload: { lines },
        })
      const commitAs = (cookie: string, lines: unknown, key?: string, hub = hubId) =>
        app.inject({
          method: 'POST',
          url: commitTrip.path,
          headers: { cookie, ...idempotencyHeader(key) },
          payload: { hub_id: hub, lines },
        })
      const list = (cookie: string) =>
        app.inject({ method: 'GET', url: listTrips.path, headers: { cookie } })
      const quoteLine = (resourceId: string, side: string, quantity: number) => [
        { resource_id: resourceId, side, quantity },
      ]

      // Quotes.
      const estimate = expectContractResponse(
        createQuote,
        200,
        await quoteAt(trader.cookie, hubId, quoteLine('metals', 'sale', 10)),
      )
      expect(estimate.lines[0]?.total_credits).toBeGreaterThan(0)
      expectContractResponse(createQuote, 400, await quoteAt(trader.cookie, hubId, []))
      expectContractResponse(
        createQuote,
        404,
        await quoteAt(trader.cookie, 'no_such_hub', quoteLine('water', 'purchase', 1)),
      )
      expectContractResponse(
        createQuote,
        409,
        await quoteAt(trader.cookie, hubId, quoteLine('polymer_parts', 'sale', 1)),
      )
      await pool.query(
        "update hub_commodities set stock = 5 where hub_id = $1 and resource_id = 'wire_spools'",
        [hubId],
      )
      const quoteLimit = expectContractResponse(
        createQuote,
        409,
        await quoteAt(trader.cookie, hubId, quoteLine('wire_spools', 'purchase', 6)),
      )
      expect(quoteLimit).toMatchObject({ error: 'hub_stock_limit' })

      // Refused commits, before any trip leaves.
      expectContractResponse(commitTrip, 400, await commitAs(trader.cookie, []))
      expectContractResponse(
        commitTrip,
        404,
        await commitAs(trader.cookie, [buy('water', 1)], undefined, 'no_such_hub'),
      )
      expectContractResponse(commitTrip, 409, await commitAs(trader.cookie, [sell(cargo + 1)]))
      expectContractResponse(commitTrip, 409, await commitAs(trader.cookie, [sell(cargo)]))
      expectContractResponse(
        commitTrip,
        409,
        await commitAs(trader.cookie, [buy('polymer_parts', 1)]),
      )
      // A purchase above the stock that still fits in the freighter.
      const commitLimit = expectContractResponse(
        commitTrip,
        409,
        await commitAs(trader.cookie, [buy('wire_spools', 6)]),
      )
      expect(commitLimit).toMatchObject({ error: 'hub_stock_limit' })
      expectContractResponse(
        commitTrip,
        409,
        await commitAs(trader.cookie, [buy('station_parts', 100)]),
      )
      const moved = expectContractResponse(
        commitTrip,
        409,
        await commitAs(trader.cookie, [sell(10, 1_000_000_000)]),
      )
      expect(moved).toMatchObject({ error: 'price_moved' })

      // A trip, its replay, a reused key, and the trip in the list.
      const trip = expectContractResponse(
        commitTrip,
        200,
        await commitAs(trader.cookie, [sell(10)], 'trade-key'),
      )
      expect(
        expectContractResponse(
          commitTrip,
          200,
          await commitAs(trader.cookie, [sell(10)], 'trade-key'),
        ),
      ).toEqual(trip)
      expectContractResponse(
        commitTrip,
        422,
        await commitAs(trader.cookie, [sell(11)], 'trade-key'),
      )
      expect(expectContractResponse(listTrips, 200, await list(trader.cookie)).trips).toEqual([
        trip.trip,
      ])
      expectContractResponse(commitTrip, 409, await commitAs(trader.cookie, [sell(10)]))

      // The refusal of a sale that pays nothing (ADR-0013).
      const seller = await joinTrader(app, { inventory: { water: 10 } })
      // Water at a base price of 1 near its max_stock: a unit sells for less than one credit.
      await pool.query(
        "update hub_commodities set base_price = 1, stock = 49000 where hub_id = $1 and resource_id = 'water'",
        [hubId],
      )
      const sellWater = { resource_id: 'water', side: 'sale' as const, quantity: 1 }
      expect(
        expectContractResponse(createQuote, 409, await quoteAt(seller.cookie, hubId, [sellWater])),
      ).toMatchObject({ error: 'zero_proceeds' })
      expect(
        expectContractResponse(
          commitTrip,
          409,
          await commitAs(seller.cookie, [{ ...sellWater, limit_total_credits: 0 }]),
        ),
      ).toMatchObject({ error: 'zero_proceeds' })

      // A station without a Trade Dock, and one whose storage is full.
      const cookie = await startGuestSession(app)
      const stationId = await readTestStationId(app, cookie)
      expectContractResponse(
        createQuote,
        409,
        await quoteAt(cookie, hubId, quoteLine('water', 'purchase', 1)),
      )
      expectContractResponse(commitTrip, 409, await commitAs(cookie, [buy('water', 1)]))
      await insertBuilding(stationId, 'trade_dock', TEST_TRADE_DOCK_SLOT, 1)
      await setStationInventory(stationId, { water: 1_000_000 })
      expectContractResponse(commitTrip, 409, await commitAs(cookie, [buy('water', 1)]))

      // A player created before the ledger has no wallet, then a player without a station.
      await pool.query('truncate table ledger_entries, accounts')
      expectContractResponse(commitTrip, 404, await commitAs(cookie, [buy('water', 1)]))
      await pool.query('delete from stations')
      expectContractResponse(
        createQuote,
        404,
        await quoteAt(cookie, hubId, quoteLine('water', 'purchase', 1)),
      )
      expectContractResponse(commitTrip, 404, await commitAs(cookie, [buy('water', 1)]))
      expectContractResponse(listTrips, 404, await list(cookie))
    })

    it('help routes', async () => {
      await clearTestDatabase()
      const app = buildContractTestServer()
      const { getHelp, createRequest, withdrawRequest, sendHelp } = apiRoutes.help
      const plenty = { water: 9_000, metals: 9_000, conductors: 9_000, carbon_materials: 9_000 }
      const receiver = await joinTrader(app)
      const helper = await joinTrader(app, { inventory: plenty })
      const call = (route: RouteContract, cookie: string, options: InjectOptions = {}) =>
        app.inject({ method: route.method, url: route.path, ...options, headers: { cookie } })
      const ask = (cookie: string, optionId: string) =>
        call(createRequest, cookie, { payload: { option_id: optionId } })
      const send = (cookie: string, id: string, key?: string) =>
        app.inject({
          method: 'POST',
          url: fillPath(sendHelp, { id }),
          headers: { cookie, ...idempotencyHeader(key) },
        })
      const openOf = async (cookie: string) => {
        const { options } = expectContractResponse(getHelp, 200, await call(getHelp, cookie))
        const asked = expectContractResponse(
          createRequest,
          200,
          await ask(cookie, options[0]?.id ?? ''),
        )
        return asked.request!
      }

      expectContractResponse(createRequest, 400, await call(createRequest, receiver.cookie))
      expectContractResponse(createRequest, 409, await ask(receiver.cookie, 'no_such_option'))
      expectContractResponse(withdrawRequest, 404, await call(withdrawRequest, receiver.cookie))
      await openOf(receiver.cookie)
      expectContractResponse(withdrawRequest, 200, await call(withdrawRequest, receiver.cookie))
      const open = await openOf(receiver.cookie)
      expectContractResponse(createRequest, 409, await ask(receiver.cookie, 'any'))

      expectContractResponse(sendHelp, 400, await send(helper.cookie, 'not-an-id'))
      expectContractResponse(sendHelp, 409, await send(receiver.cookie, open.id))
      expectContractResponse(sendHelp, 409, await send(await startGuestSession(app), open.id))
      await db
        .update(helpRequests)
        .set({ resources: [{ resource_key: 'water', amount: 5_000 }] })
        .where(eq(helpRequests.id, open.id))
      expect(
        expectContractResponse(sendHelp, 409, await send(helper.cookie, open.id)),
      ).toMatchObject({ error: 'cargo_capacity_exceeded' })
      await db
        .update(helpRequests)
        .set({ resources: open.resources })
        .where(eq(helpRequests.id, open.id))
      await setStationInventory(
        helper.stationId,
        Object.fromEntries(Object.keys(plenty).map((resource) => [resource, 0])),
      )
      expectContractResponse(sendHelp, 409, await send(helper.cookie, open.id))
      await setStationInventory(helper.stationId, plenty)

      const sent = expectContractResponse(sendHelp, 200, await send(helper.cookie, open.id, 'key'))
      expect(sent.trip.help_request_id).toBe(open.id)
      expectContractResponse(sendHelp, 404, await send(helper.cookie, open.id))
      expectContractResponse(getHelp, 200, await call(getHelp, receiver.cookie))
      // The second request of the day has expired, and a third one has to wait.
      const second = await openOf(receiver.cookie)
      await db
        .update(helpRequests)
        .set({
          requestedAt: sql`${helpRequests.requestedAt} - interval '2 milliseconds'`,
          expiresAt: sql`${helpRequests.requestedAt} - interval '1 millisecond'`,
        })
        .where(eq(helpRequests.id, second.id))
      expect(
        expectContractResponse(createRequest, 409, await ask(receiver.cookie, 'any')),
      ).toMatchObject({ error: 'help_not_ready' })
      const another = await openOf((await joinTrader(app)).cookie)
      expectContractResponse(sendHelp, 422, await send(helper.cookie, another.id, 'key'))
      expect(
        expectContractResponse(sendHelp, 409, await send(helper.cookie, another.id)),
      ).toMatchObject({ error: 'no_free_freighter' })

      await pool.query('delete from stations')
      expectContractResponse(getHelp, 404, await call(getHelp, helper.cookie))
      expectContractResponse(createRequest, 404, await ask(helper.cookie, 'any'))
      expectContractResponse(withdrawRequest, 404, await call(withdrawRequest, helper.cookie))
      expectContractResponse(sendHelp, 404, await send(helper.cookie, another.id))
    })

    it('contract routes', async () => {
      await clearTestDatabase()
      await bootstrapTestHubs()
      const week = DELIVERY_TEST_WEEK
      const { marsContractId } = await insertDeliveryContracts(week, {
        path: EXAMPLE_CYCLER_PATH,
        demandUnits: 5,
      })
      const clock = createTestClock(new Date('2027-01-06T12:00:00.000Z'))
      const app = buildContractTestServer(clock)
      const { listContracts, getLeaderboard, createQuote } = apiRoutes.contract
      const { commitTrip } = apiRoutes.trade
      const gate = testGameCatalog.config.contracts.min_trade_dock_level
      const trader = await joinTrader(app, {
        tradeDockLevel: gate,
        inventory: { station_parts: 100 },
      })
      const deliver = (contractId: string, quantity: number) => [
        { side: 'deliver', contract_id: contractId, quantity },
      ]
      const read = (cookie: string, query = '') =>
        app.inject({ method: 'GET', url: `${listContracts.path}${query}`, headers: { cookie } })
      const board = (contractId: string, query = '') =>
        app.inject({
          method: 'GET',
          url: `${fillPath(getLeaderboard, { contractId })}${query}`,
          headers: { cookie: trader.cookie },
        })
      const quote = (cookie: string, lines: unknown) =>
        app.inject({
          method: 'POST',
          url: createQuote.path,
          headers: { cookie },
          payload: { lines },
        })
      const quoteLines = (contractId: string, quantity: number) => [
        { contract_id: contractId, quantity },
      ]
      const commit = (cookie: string, payload: Record<string, unknown>) =>
        app.inject({ method: 'POST', url: commitTrip.path, headers: { cookie }, payload })
      const toCycler = (lines: unknown) => ({ destination: 'cycler', lines })

      const listed = expectContractResponse(listContracts, 200, await read(trader.cookie))
      expect(listed.contracts.map((contract) => contract.id)).toContain(marsContractId)
      expectContractResponse(listContracts, 400, await read(trader.cookie, '?week=monday'))
      expectContractResponse(listContracts, 404, await read(trader.cookie, '?week=2027-01-18'))
      expectContractResponse(getLeaderboard, 200, await board(marsContractId))
      expectContractResponse(getLeaderboard, 400, await board(marsContractId, '?cursor=bad'))
      expectContractResponse(getLeaderboard, 404, await board(unknownUuid))

      // Quotes and commits that pass or fail on the request or the contract.
      expectContractResponse(
        createQuote,
        200,
        await quote(trader.cookie, quoteLines(marsContractId, 1)),
      )
      expectContractResponse(createQuote, 400, await quote(trader.cookie, []))
      expectContractResponse(
        createQuote,
        404,
        await quote(trader.cookie, quoteLines(unknownUuid, 1)),
      )
      expectContractResponse(
        createQuote,
        409,
        await quote(trader.cookie, quoteLines(marsContractId, 6)),
      )
      const trip = expectContractResponse(
        commitTrip,
        200,
        await commit(trader.cookie, toCycler(deliver(marsContractId, 1))),
      )
      expect(trip.trip.destination).toBe('cycler')
      expectContractResponse(
        commitTrip,
        404,
        await commit(trader.cookie, toCycler(deliver(unknownUuid, 1))),
      )
      expectContractResponse(
        commitTrip,
        409,
        await commit(trader.cookie, toCycler(deliver(marsContractId, 5))),
      )
      expectContractResponse(
        commitTrip,
        409,
        await commit(trader.cookie, { hub_id: 'ares_depot', lines: deliver(marsContractId, 1) }),
      )

      // A station below the gate.
      const locked = await joinTrader(app, { tradeDockLevel: 1 })
      expectContractResponse(
        createQuote,
        409,
        await quote(locked.cookie, quoteLines(marsContractId, 1)),
      )
      expectContractResponse(
        commitTrip,
        409,
        await commit(locked.cookie, toCycler(deliver(marsContractId, 1))),
      )

      // Too late for this station, then a closed contract.
      const last = lastDeliveryInstant(
        EXAMPLE_CYCLER_PATH,
        week,
        trader.position,
        testGameConfig.tradeDock.freighter.moveSpeedUnitsPerMin,
      )
      if (last === null) {
        throw new Error('the station must be in reach of the cycler this week')
      }
      clock.set(new Date(last + 1))
      expectContractResponse(
        createQuote,
        409,
        await quote(trader.cookie, quoteLines(marsContractId, 1)),
      )
      expectContractResponse(
        commitTrip,
        409,
        await commit(trader.cookie, toCycler(deliver(marsContractId, 1))),
      )
      await insertWeekRow(weekAfter(week, 1))
      expectContractResponse(
        createQuote,
        409,
        await quote(trader.cookie, quoteLines(marsContractId, 1)),
      )
      expectContractResponse(
        commitTrip,
        409,
        await commit(trader.cookie, toCycler(deliver(marsContractId, 1))),
      )

      // A player without a station.
      await pool.query('delete from stations where id = $1', [locked.stationId])
      expectContractResponse(
        createQuote,
        404,
        await quote(locked.cookie, quoteLines(marsContractId, 1)),
      )
    })

    it('leaderboard routes', async () => {
      await clearTestDatabase()
      const app = buildContractTestServer()
      const route = apiRoutes.leaderboard.getLeaderboard
      const cookie = await startGuestSession(app)
      await app.inject({
        method: 'GET',
        url: apiRoutes.station.getStation.path,
        headers: { cookie },
      })

      const body = expectContractResponse(
        route,
        200,
        await app.inject({ method: 'GET', url: route.path, headers: { cookie } }),
      )
      expectContractResponse(
        route,
        400,
        await app.inject({
          method: 'GET',
          url: `${route.path}?station=not-a-uuid`,
          headers: { cookie },
        }),
      )
      expect(body).toMatchObject({ player_count: 1, entries: [{ rank: 1, is_own: true }] })
      expect(body.own?.rank).toBe(1)
    })

    it('objective routes', async () => {
      await clearTestDatabase()
      const app = buildContractTestServer()
      const route = apiRoutes.objective.listObjectives
      const cookie = await startGuestSession(app)

      const body = expectContractResponse(
        route,
        200,
        await app.inject({ method: 'GET', url: route.path, headers: { cookie } }),
      )
      expect(body.objectives.length).toBeGreaterThan(0)
      expect(body.objectives.every((objective) => objective.completed_at === null)).toBe(true)
    })

    it('chat routes', async () => {
      await clearTestDatabase()
      const review = vi.fn<ChatModerator['review']>().mockResolvedValue('allowed')
      const sender = new FakeEmail()
      const app = buildContractTestServer(undefined, { chatModerator: { review }, email: sender })
      const { listMessages, postMessage, reportMessage, blockPlayer, unblockPlayer } =
        apiRoutes.chat
      const { viewReport, decide } = apiRoutes.chatModeration
      const cookie = await startGuestSession(app)
      const post = (body: string, sender = cookie) =>
        app.inject({
          method: 'POST',
          url: postMessage.path,
          headers: { cookie: sender },
          payload: { body },
        })
      const list = (query: string) =>
        app.inject({ method: 'GET', url: `${listMessages.path}${query}`, headers: { cookie } })

      expectContractResponse(postMessage, 400, await post(''))
      review.mockResolvedValueOnce('unavailable')
      expectContractResponse(postMessage, 503, await post('unchecked'))
      const posted = env.CHAT_POST_MAX - 1
      for (let i = 0; i < posted; i += 1) {
        expectContractResponse(postMessage, 200, await post(`message ${i}`))
      }
      expect(expectContractResponse(postMessage, 429, await post('one more'))).toEqual({
        error: 'chat_too_fast',
      })

      const page = expectContractResponse(listMessages, 200, await list(''))
      expect(page.messages).toHaveLength(posted)
      expectContractResponse(listMessages, 400, await list('?before=1&after=1'))

      const rudeCookie = await startGuestSession(app)
      review.mockResolvedValueOnce('refused')
      for (const error of ['chat_message_refused', 'chat_banned']) {
        const refused = await post('rude', rudeCookie)
        expect(expectContractResponse(postMessage, 409, refused).error).toBe(error)
      }

      const [message] = page.messages
      const call = (route: RouteContract, params: Record<string, string>, payload?: object) =>
        app.inject({
          method: route.method,
          url: fillPath(route, params),
          headers: { cookie: rudeCookie },
          payload,
        })
      const report = (messageId: string, reason = 'spam') =>
        call(reportMessage, { messageId }, { reason })
      const messageId = String(message?.id)
      expectContractResponse(reportMessage, 400, await report(messageId, 'boring'))
      expectContractResponse(reportMessage, 404, await report('999999'))
      sender.isDown = true
      expectContractResponse(reportMessage, 503, await report(messageId))
      sender.isDown = false
      expectContractResponse(reportMessage, 200, await report(messageId))

      const token = /#token=(\S+)/.exec(sender.sent[0]?.text ?? '')?.[1]
      const decision = { token, action: 'suspend', days: 1 }
      for (const [route, body] of [
        [viewReport, { token }],
        [decide, decision],
      ] as const) {
        expectContractResponse(route, 200, await call(route, {}, body))
        expectContractResponse(route, 400, await call(route, {}, {}))
        expectContractResponse(route, 404, await call(route, {}, { ...body, token: 'unknown' }))
      }
      expect(expectContractResponse(postMessage, 409, await post('hello')).error).toBe(
        'chat_suspended',
      )

      const playerId = message?.author_id ?? ''
      expectContractResponse(blockPlayer, 200, await call(blockPlayer, { playerId }))
      expectContractResponse(
        blockPlayer,
        404,
        await call(blockPlayer, { playerId: '00000000-0000-4000-8000-000000000000' }),
      )
      expectContractResponse(unblockPlayer, 200, await call(unblockPlayer, { playerId }))
      for (const route of [blockPlayer, unblockPlayer]) {
        expectContractResponse(route, 400, await call(route, { playerId: 'nobody' }))
      }
    })

    it('shop routes', async () => {
      const shop = apiRoutes.shop
      const { deals } = testGameCatalog.config.shop
      const buyer = await startBuyer()
      const { app, payments, services } = buyer
      const call = (route: RouteContract, dealId = deals[0].id) =>
        app.inject({
          method: route.method,
          url: fillPath(route, { dealId }),
          headers: { cookie: buyer.cookie },
          payload: route.body === undefined ? undefined : { immediate_delivery: true },
        })

      expectContractResponse(shop.getShop, 200, await call(shop.getShop))
      expectContractResponse(shop.claimGift, 409, await call(shop.claimGift))
      await finishConstruction(buyer, 'refinery')
      expectContractResponse(shop.claimGift, 200, await call(shop.claimGift))
      expectContractResponse(shop.showDeal, 200, await call(shop.showDeal))
      expectContractResponse(shop.showDeal, 409, await call(shop.showDeal, 'unknown'))
      expectContractResponse(shop.createCheckout, 409, await call(shop.createCheckout, 'unknown'))
      for (const route of [shop.showDeal, shop.createCheckout]) {
        expectContractResponse(route, 400, await call(route, ''))
      }
      const unasked = await app.inject({
        method: 'POST',
        url: shop.createVipCheckout.path,
        headers: { cookie: buyer.cookie },
        payload: {},
      })
      expectContractResponse(shop.createVipCheckout, 400, unasked)
      expectContractResponse(shop.cancelVip, 409, await call(shop.cancelVip))

      for (const route of [shop.createCheckout, shop.createVipCheckout]) {
        payments.isDown = true
        expectContractResponse(route, 503, await call(route))
        payments.isDown = false
        expectContractResponse(route, 200, await call(route))
        await db.update(players).set({ authType: 'guest' })
        expectContractResponse(route, 409, await call(route))
        await db.update(players).set({ authType: 'local' })
      }

      const purchase = (await readPurchases()).find((row) => row.productId !== deals[0].id)!
      payments.subscriptions.set('sub_1', {
        subscriptionId: 'sub_1',
        purchaseId: purchase.id,
        customerId: 'cus_1',
        status: 'active',
        paidUntil: new Date(buyer.clock.now().getTime() + 60_000),
        paymentId: 'pi_1',
      })
      const event = { kind: 'subscription', subscriptionId: 'sub_1' } as const
      expectContractResponse(shop.stripeWebhook, 400, await sendEvent(buyer, event, 'forged'))
      payments.isDown = true
      expectContractResponse(shop.stripeWebhook, 503, await sendEvent(buyer, event))
      payments.isDown = false
      expectContractResponse(shop.stripeWebhook, 200, await sendEvent(buyer, event))

      expectContractResponse(shop.createVipCheckout, 409, await call(shop.createVipCheckout))
      payments.isDown = true
      expectContractResponse(shop.cancelVip, 503, await call(shop.cancelVip))
      await db.update(players).set({ passwordHash: null })
      const { deleteAccount } = apiRoutes.auth
      const undeleted = await app.inject({
        method: 'POST',
        url: deleteAccount.path,
        headers: { cookie: buyer.cookie },
        payload: {},
      })
      expectContractResponse(deleteAccount, 503, undeleted)
      payments.isDown = false
      expectContractResponse(shop.cancelVip, 200, await call(shop.cancelVip))

      services.env = { ...services.env, SHOP_ENABLED: false }
      expectContractResponse(shop.createVipCheckout, 409, await call(shop.createVipCheckout))
    })

    it('shop routes of the phone apps', async () => {
      const shop = apiRoutes.shop
      const { deals, vip } = testGameCatalog.config.shop
      const buyer = await startBuyer()
      const { apple } = buyer.appStores
      const call = (route: RouteContract, payload: object, cookie = buyer.cookie) =>
        buyer.app.inject({
          method: route.method,
          url: fillPath(route, { dealId: deals[0].id }),
          headers: { cookie },
          payload,
        })
      const badQuery = await buyer.app.inject({
        method: 'GET',
        url: `${shop.getShop.path}?store=other`,
        headers: { cookie: buyer.cookie },
      })
      expectContractResponse(shop.getShop, 400, badQuery)

      const opened = await call(shop.createCheckout, { immediate_delivery: true })
      expect(opened.statusCode).toBe(200)
      buyer.payments.isDown = true
      const order = { store: 'apple' }
      expectContractResponse(shop.createStoreOrder, 503, await call(shop.createStoreOrder, order))
      buyer.payments.isDown = false
      const ordered = expectContractResponse(
        shop.createStoreOrder,
        200,
        await call(shop.createStoreOrder, order),
      )
      expectContractResponse(
        shop.createVipStoreOrder,
        200,
        await call(shop.createVipStoreOrder, order),
      )
      for (const route of [shop.createStoreOrder, shop.createVipStoreOrder]) {
        expectContractResponse(route, 400, await call(route, { store: 'web' }))
      }

      apple.purchases.set('1', {
        billing: 'once',
        transactionId: '1',
        storeProductId: ordered.store_product_id,
        status: 'paid',
        orderToken: ordered.order_token,
        previousTransactionId: null,
        isTest: false,
      })
      const { submitStorePurchase: submit } = shop
      const purchase = {
        store: 'apple',
        store_product_id: ordered.store_product_id,
        transaction_id: '1',
      }
      expectContractResponse(submit, 200, await call(submit, purchase))
      expectContractResponse(submit, 400, await call(submit, { ...purchase, transaction_id: '/' }))
      const unknown = await call(submit, { ...purchase, transaction_id: '2' })
      expectContractResponse(submit, 409, unknown)

      const ref = JSON.stringify({ billing: 'once', transactionId: '1' })
      const notifications = [
        [shop.appleWebhook, (data: string) => ({ signedPayload: data })],
        [shop.googleWebhook, (data: string) => ({ message: { data } })],
      ] as const
      buyer.appStores.google.purchases.set('1', apple.purchases.get('1')!)
      for (const [route, toBody] of notifications) {
        expectContractResponse(route, 200, await call(route, toBody(ref)))
        expectContractResponse(route, 400, await call(route, toBody('forged')))
      }
      apple.isDown = true
      buyer.appStores.google.isDown = true
      for (const [route, toBody] of notifications) {
        expectContractResponse(route, 503, await call(route, toBody(ref)))
      }
      expectContractResponse(submit, 503, await call(submit, purchase))
      apple.isDown = false
      const otherCookie = await startGuestSession(buyer.app)
      expectContractResponse(submit, 409, await call(submit, purchase, otherCookie))
      for (const [route] of notifications) {
        expectContractResponse(route, 400, await call(route, {}))
      }

      const [subscribed] = (await readPurchases()).filter((row) => row.productId === vip.id)
      await db.insert(vipSubscriptions).values({
        playerId: buyer.playerId,
        purchaseId: subscribed.id,
        store: 'apple',
        subscriptionId: 's1',
        status: 'active',
        paidUntil: new Date(buyer.clock.now().getTime() + 60_000),
        createdAt: buyer.clock.now(),
        updatedAt: buyer.clock.now(),
      })
      expectContractResponse(
        shop.createVipStoreOrder,
        409,
        await call(shop.createVipStoreOrder, order),
      )
      await db.update(vipSubscriptions).set({ status: 'past_due', paidUntil: buyer.clock.now() })
      expectContractResponse(
        shop.createVipStoreOrder,
        503,
        await call(shop.createVipStoreOrder, order),
      )
      expectContractResponse(shop.cancelVip, 409, await call(shop.cancelVip, {}))
      expectContractResponse(shop.createStoreOrder, 409, await call(shop.createStoreOrder, order))

      await db.delete(purchases).where(eq(purchases.productId, deals[0].id))
      await db.update(players).set({ authType: 'guest' })
      for (const route of [shop.createStoreOrder, shop.createVipStoreOrder]) {
        expectContractResponse(route, 409, await call(route, order))
      }
      buyer.services.env = { ...buyer.services.env, APPLE_STORE_ENABLED: false }
      expectContractResponse(
        shop.createVipStoreOrder,
        409,
        await call(shop.createVipStoreOrder, order),
      )
    })

    it('stream routes', async () => {
      await clearTestDatabase()
      const app = buildContractTestServer()
      const route = apiRoutes.stream.open
      const cookie = await startGuestSession(app)
      const open = () =>
        app.inject({ method: 'GET', url: route.path, headers: { cookie }, payloadAsStream: true })

      try {
        for (let i = 0; i < env.STREAM_MAX_PER_PLAYER; i += 1) {
          expect(await expectContractStream(route, await open())).toMatch(/^retry: \d+\n\n/)
        }
        const refused = await app.inject({ method: 'GET', url: route.path, headers: { cookie } })
        expect(expectContractResponse(route, 429, refused)).toEqual({
          error: 'stream_limit_reached',
        })
      } finally {
        // Ends the open streams.
        await app.close()
      }
    })

    // Must stay the last test of the file: every other test fills `exercisedResponses`.
    it('exercised every declared response that HTTP can produce', ({ task, skip }) => {
      const otherTests = listTests(task.file).filter((test) => test !== task)
      const notPassed = otherTests.filter((test) => test.result?.state !== 'pass')
      skip(
        notPassed.length > 0,
        `needs every other test of this file to run and pass first (filtered run, or a failure): ${notPassed.map((test) => test.name).join(', ')}`,
      )

      const declared = declaredResponseKeys()
      const skipped = UNREACHABLE_RESPONSES

      expect([...skipped.keys()].filter((key) => !declared.includes(key))).toEqual([])
      expect([...skipped.keys()].filter((key) => exercisedResponses.has(key))).toEqual([])
      expect([...exercisedResponses].filter((key) => !declared.includes(key))).toEqual([])
      expect(declared.filter((key) => !exercisedResponses.has(key) && !skipped.has(key))).toEqual(
        [],
      )
    })
  })
})
