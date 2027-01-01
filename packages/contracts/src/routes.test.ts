import { describe, expect, expectTypeOf, it } from 'vitest'
import { z } from 'zod'
import {
  API_ERROR_CODES,
  API_ERROR_STATUS,
  apiErrorResponseSchema,
  DETAILED_ERROR_CODES,
  idempotencyKeyReusedErrorSchema,
  invalidPayloadErrorSchema,
  rateLimitedErrorSchema,
  requestErrorResponses,
  unauthorizedErrorSchema,
  type ApiErrorResponse,
} from './errors.js'
import { notModifiedResponseSchema } from './common.js'
import { IDEMPOTENCY_KEY_MAX_LENGTH, idempotencyKeySchema } from './idempotency.js'
import { notReadyReasonSchema, type NotReadyResponse } from './health.js'
import { RATE_LIMIT_BUDGETS, type RouteContract } from './route.js'
import { apiRoutes, listApiRoutes } from './routes.js'
import { chatPostRefusedErrorSchema } from './chat.js'
import { STREAM_EVENT_NAMES, streamEventSchemas, streamRefusedErrorSchema } from './stream.js'

type ErrorResponseBody<Route extends RouteContract> = {
  [Status in keyof Route['responses']]: Status extends number
    ? `${Status}` extends `${4 | 5}${string}`
      ? z.infer<Route['responses'][Status]>
      : never
    : never
}[keyof Route['responses']]

type AnyApiRoute = {
  [Area in keyof typeof apiRoutes]: (typeof apiRoutes)[Area][keyof (typeof apiRoutes)[Area]]
}[keyof typeof apiRoutes]

type AnyErrorResponseBody = AnyApiRoute extends infer Route
  ? Route extends RouteContract
    ? ErrorResponseBody<Route>
    : never
  : never

/** For the refusals whose details have a shape of their own, one with such details. */
const sampleErrorBodies: ApiErrorResponse[] = [
  ...API_ERROR_CODES.flatMap((code) => [
    { error: code },
    { error: code, details: [{ code: 'custom', path: ['field'], message: 'Invalid' }] },
  ]),
  ...(['chat_message_refused', 'chat_banned'] as const).map((error) => ({
    error,
    details: [{ message: 'banned', retry_after_seconds: 60 }],
  })),
  { error: 'chat_suspended', details: [{ message: 'suspended', until: null }] },
  {
    error: 'hub_stock_limit',
    details: [
      {
        message: 'over the stock limit',
        path: ['lines', 0],
        resource_id: 'water',
        side: 'sale',
        quantity: 10,
        max_quantity: 3,
      },
    ],
  },
  {
    error: 'zero_proceeds',
    details: [{ message: 'pays nothing', path: ['lines', 0], resource_id: 'slag', quantity: 1 }],
  },
  {
    error: 'price_moved',
    details: [
      {
        message: 'worse than its limit',
        path: ['lines', 0],
        resource_id: 'water',
        side: 'sale',
        quantity: 10,
        total_credits: 90,
        commission_credits: 6,
        limit_total_credits: 100,
        moved: true,
      },
    ],
  },
]

function declaredSchema(route: RouteContract, status: number): z.ZodType | undefined {
  return route.responses[status]
}

describe('apiRoutes', () => {
  const routes = listApiRoutes()

  it('names every route as <area>.<route>', () => {
    expect(routes.map(({ name }) => name)).toContain('station.getStation')
    expect(routes.map(({ name }) => name)).toContain('auth.loginAlias')
  })

  it('declares each method and path once', () => {
    const keys = routes.map(({ route }) => `${route.method} ${route.path}`)
    expect(new Set(keys).size).toBe(keys.length)
  })

  it('declares exactly one success status per route, and it is 200', () => {
    for (const { name, route } of routes) {
      const successStatuses = Object.keys(route.responses)
        .map(Number)
        .filter((status) => status < 300)
      expect(successStatuses, name).toEqual([200])
    }
  })

  it('declares no status from 300 to 399 except a bodiless 304 on a GET route', () => {
    const conditionalRoutes: string[] = []
    for (const { name, route } of routes) {
      const redirectStatuses = Object.keys(route.responses)
        .map(Number)
        .filter((status) => status >= 300 && status < 400)
      if (redirectStatuses.length === 0) {
        continue
      }

      expect(redirectStatuses, name).toEqual([304])
      expect(route.method, name).toBe('GET')
      expect(declaredSchema(route, 304), name).toBe(notModifiedResponseSchema)
      conditionalRoutes.push(name)
    }

    expect(conditionalRoutes).toEqual(['catalog.getCatalog'])
  })

  it('declares 400 invalid_payload on every route that reads an input', () => {
    for (const { name, route } of routes) {
      if (!route.params && !route.query && !route.body) {
        continue
      }

      const schema = declaredSchema(route, 400)
      expect(schema, name).toBeDefined()
      expect(
        schema?.safeParse({ error: 'invalid_payload', details: [{ message: 'x' }] }).success,
        name,
      ).toBe(true)
    }
  })

  it('declares path parameters for exactly the routes whose path has some', () => {
    for (const { name, route } of routes) {
      const pathParams = [...route.path.matchAll(/:(\w+)/g)].map((match) => match[1])
      const declared =
        route.params instanceof z.ZodObject ? Object.keys(route.params.shape).sort() : []
      expect(declared, name).toEqual(pathParams.sort())
    }
  })

  it('accepts only the declared codes for each error status', () => {
    const notFound = declaredSchema(apiRoutes.station.updateBuilding, 404)
    expect(notFound?.safeParse({ error: 'building_not_found' }).success).toBe(true)
    expect(notFound?.safeParse({ error: 'asteroid_not_found' }).success).toBe(false)
    expect(notFound?.safeParse({ error: 'building_not_found', extra: true }).success).toBe(false)
  })

  it('accepts both invalid_payload and domain codes where a status carries both', () => {
    const badRequest = declaredSchema(apiRoutes.station.createBuilding, 400)
    expect(badRequest?.safeParse({ error: 'unsupported_building_type' }).success).toBe(true)
    expect(badRequest?.safeParse({ error: 'invalid_payload', details: [] }).success).toBe(true)
    expect(badRequest?.safeParse({ error: 'slot_occupied' }).success).toBe(false)
  })

  it('uses the error envelope for every error status except the 503 of /ready', () => {
    for (const { name, route } of routes) {
      for (const [status, schema] of Object.entries(route.responses)) {
        if (Number(status) < 400 || route === apiRoutes.health.ready) {
          continue
        }

        const accepted = sampleErrorBodies.filter((body) => schema.safeParse(body).success)
        expect(accepted, `${name} ${status} accepts no API_ERROR_CODES entry`).not.toEqual([])
        for (const body of accepted) {
          expect(apiErrorResponseSchema.safeParse(body).success, `${name} ${status}`).toBe(true)
        }
      }
    }

    for (const reason of notReadyReasonSchema.options) {
      expect(
        apiRoutes.health.ready.responses[503].safeParse({ status: 'not_ready', reason }).success,
      ).toBe(true)
    }
    expect(apiRoutes.health.ready.responses[503].safeParse({ status: 'not_ready' }).success).toBe(
      false,
    )
  })

  it('declares every error code under the status API_ERROR_STATUS gives it', () => {
    for (const { name, route } of routes) {
      for (const [status, schema] of Object.entries(route.responses)) {
        if (Number(status) < 400 || route === apiRoutes.health.ready) {
          continue
        }

        for (const code of API_ERROR_CODES) {
          if (
            sampleErrorBodies.some((body) => body.error === code && schema.safeParse(body).success)
          ) {
            expect(API_ERROR_STATUS[code], `${name} declares ${code} under ${status}`).toBe(
              Number(status),
            )
          }
        }
      }
    }
  })

  it('types every error body as an ApiErrorResponse, except the 503 of /ready', () => {
    expectTypeOf<Exclude<AnyErrorResponseBody, NotReadyResponse>>().toExtend<ApiErrorResponse>()
    expectTypeOf<AnyErrorResponseBody>().not.toExtend<ApiErrorResponse>()
  })

  it('declares 429 rate_limited on exactly the routes that name a rate-limit budget', () => {
    const rateLimited = routes.filter(({ route }) => declaredSchema(route, 429) !== undefined)
    const budgeted = routes.filter(({ route }) => route.rateLimit !== undefined)
    expect(rateLimited.map(({ name }) => name)).toEqual(budgeted.map(({ name }) => name))
    for (const { name, route } of rateLimited) {
      // The stream route adds `stream_limit_reached` to the same status, and the chat route
      // `chat_too_fast`.
      const expected =
        route.stream === true
          ? streamRefusedErrorSchema
          : name === 'chat.postMessage'
            ? chatPostRefusedErrorSchema
            : rateLimitedErrorSchema
      expect(declaredSchema(route, 429), name).toBe(expected)
      expect(declaredSchema(route, 429)?.safeParse({ error: 'rate_limited' }).success, name).toBe(
        true,
      )
      expect(RATE_LIMIT_BUDGETS, name).toContain(route.rateLimit)
    }
  })

  it('declares the live update stream as the one stream route, a GET on the stream budget', () => {
    const streams = routes.filter(({ route }) => route.stream === true)
    expect(streams.map(({ name }) => name)).toEqual(['stream.open'])
    for (const { name, route } of streams) {
      expect(route.method, name).toBe('GET')
      expect(route.rateLimit, name).toBe('stream')
      expect(declaredSchema(route, 401), name).toBe(unauthorizedErrorSchema)
      expect(streamRefusedErrorSchema.parse({ error: 'stream_limit_reached' })).toEqual({
        error: 'stream_limit_reached',
      })
    }
    expect(routes.filter(({ route }) => route.rateLimit === 'stream')).toEqual(streams)
  })

  it('parses the data of every stream event, and refuses other data', () => {
    expect(STREAM_EVENT_NAMES).toEqual(['journal', 'chat', 'chat_removed'])
    expect(streamEventSchemas.journal.parse({})).toEqual({})
    const posted = {
      message: {
        id: 2,
        author_id: null,
        author_name: 'Ada',
        body: 'hello',
        sent_at: '2026-03-11T18:00:00.000Z',
        is_own: false,
      },
      previous_id: 1,
    }
    expect(streamEventSchemas.chat.parse(posted)).toEqual(posted)
    expect(streamEventSchemas.chat.parse({ ...posted, previous_id: null }).previous_id).toBeNull()
    expect(streamEventSchemas.chat.safeParse({}).success).toBe(false)
    expect(streamEventSchemas.chat_removed.parse({})).toEqual({})
    expect(streamEventSchemas.journal.safeParse({ entries: [] }).success).toBe(false)
  })

  it('rate-limits sign-in, player creation and credentials on the auth budget', () => {
    const auth = routes.filter(({ route }) => route.rateLimit === 'auth')
    expect(auth.map(({ name }) => name)).toEqual([
      'auth.startNow',
      'auth.login',
      'auth.loginAlias',
      'auth.googleSignIn',
      'auth.googleLink',
      'auth.appleSignIn',
      'auth.appleLink',
      'auth.accountSettings',
      'auth.resetPassword',
      'auth.deleteAccount',
    ])
  })

  it('rate-limits every route that sends an email, and the chat reports on a budget of their own', () => {
    const email = routes.filter(({ route }) => route.rateLimit === 'email')
    expect(email.map(({ name }) => name)).toEqual([
      'auth.requestPasswordReset',
      'site.sendContactMessage',
    ])
    const reports = routes.filter(({ route }) => route.rateLimit === 'report')
    expect(reports.map(({ name }) => name)).toEqual(['chat.reportMessage'])
  })

  it('rate-limits the quotes and the trip commit on the trade budget (ADR-0013)', () => {
    const trade = routes.filter(({ route }) => route.rateLimit === 'trade')
    expect(trade.map(({ name }) => name)).toEqual([
      'hub.createQuote',
      'trade.commitTrip',
      'contract.createQuote',
      'help.sendHelp',
    ])
  })

  it('rate-limits every other state-changing route on the write budget', () => {
    const write = routes.filter(({ route }) => route.rateLimit === 'write')
    expect(write.map(({ name }) => name)).toEqual([
      'auth.logout',
      'station.createBuilding',
      'station.updateBuilding',
      'station.cancelWaitingBuild',
      'station.setCourse',
      'station.discardGoods',
      'production.startProduction',
      'production.stopProduction',
      'map.scanAsteroid',
      'mining.startOperation',
      'mining.cancelWaitingTrip',
      'mining.recallOperation',
      'journal.awaySummarySeen',
      'presence.record',
      'help.createRequest',
      'help.withdrawRequest',
      'shop.claimGift',
      'shop.showDeal',
      'shop.createCheckout',
      'shop.createVipCheckout',
      'shop.cancelVip',
      'shop.createStoreOrder',
      'shop.createVipStoreOrder',
      'shop.submitStorePurchase',
      'shop.appleWebhook',
      'shop.googleWebhook',
      'shop.stripeWebhook',
      'chat.postMessage',
      'chat.blockPlayer',
      'chat.unblockPlayer',
      'chatModeration.viewReport',
      'chatModeration.decide',
    ])
    for (const { name, route } of routes) {
      if (route.method !== 'GET') {
        expect(route.rateLimit, name).toBeDefined()
      }
    }
  })

  it('marks the station, production, mining and trade commands idempotent, with 422 idempotency_key_reused', () => {
    const idempotent = routes.filter(({ route }) => route.idempotent === true)
    expect(idempotent.map(({ name }) => name)).toEqual([
      'station.createBuilding',
      'station.updateBuilding',
      'station.cancelWaitingBuild',
      'station.setCourse',
      'station.discardGoods',
      'production.startProduction',
      'production.stopProduction',
      'mining.startOperation',
      'mining.cancelWaitingTrip',
      'mining.recallOperation',
      'trade.commitTrip',
      'help.sendHelp',
    ])
    for (const { name, route } of routes) {
      const declares422 = declaredSchema(route, 422) !== undefined
      expect(declares422, name).toBe(route.idempotent === true)
    }
    for (const { name, route } of idempotent) {
      expect(route.method, name).not.toBe('GET')
      expect(declaredSchema(route, 422), name).toBe(idempotencyKeyReusedErrorSchema)
      expect(
        declaredSchema(route, 400)?.safeParse({ error: 'invalid_payload', details: [] }).success,
        name,
      ).toBe(true)
    }
  })

  it('requires details on invalid_payload', () => {
    expect(invalidPayloadErrorSchema.safeParse({ error: 'invalid_payload' }).success).toBe(false)
  })

  it('requires the time left of the ban on both chat refusals', () => {
    const conflict = declaredSchema(apiRoutes.chat.postMessage, 409)
    for (const error of ['chat_message_refused', 'chat_banned']) {
      const body = (retryAfter: number) => ({
        error,
        details: [{ message: 'banned', retry_after_seconds: retryAfter }],
      })
      expect(conflict?.safeParse(body(60)).success, error).toBe(true)
      expect(conflict?.safeParse(body(0)).success, error).toBe(false)
      expect(conflict?.safeParse({ error }).success, error).toBe(false)
    }
  })

  it('requires the details of the trade refusals that carry them, and only on those codes', () => {
    const conflict = declaredSchema(apiRoutes.trade.commitTrip, 409)
    const [stockLimit, zeroProceeds, priceMoved] = sampleErrorBodies.slice(-3)
    for (const body of [stockLimit, zeroProceeds, priceMoved]) {
      expect(conflict?.safeParse(body).success, body?.error).toBe(true)
      expect(declaredSchema(apiRoutes.hub.createQuote, 409)?.safeParse(body).success).toBe(
        body?.error !== 'price_moved',
      )
    }
    expect(conflict?.safeParse({ error: 'hub_stock_limit' }).success).toBe(false)
    expect(conflict?.safeParse({ error: 'zero_proceeds' }).success).toBe(false)
    expect(conflict?.safeParse({ ...zeroProceeds, error: 'hub_stock_limit' }).success).toBe(false)
    expect(conflict?.safeParse({ error: 'price_moved', details: [{ message: 'x' }] }).success).toBe(
      false,
    )
    expect(conflict?.safeParse({ ...stockLimit, error: 'price_moved' }).success).toBe(false)
    expect(conflict?.safeParse({ error: 'storage_full' }).success).toBe(true)
    for (const code of DETAILED_ERROR_CODES) {
      expect(API_ERROR_CODES).toContain(code)
    }
  })
})

describe('requestErrorResponses', () => {
  it('declares each error code under the status API_ERROR_STATUS gives it', () => {
    for (const [status, schema] of Object.entries(requestErrorResponses)) {
      const accepted = sampleErrorBodies.filter((body) => schema.safeParse(body).success)
      expect(accepted, status).not.toEqual([])
      for (const body of accepted) {
        expect(API_ERROR_STATUS[body.error], `${body.error} under ${status}`).toBe(Number(status))
        expect(apiErrorResponseSchema.safeParse(body).success).toBe(true)
      }
    }
  })

  it('accepts no detail on internal_error', () => {
    expect(requestErrorResponses[500].safeParse({ error: 'internal_error' }).success).toBe(true)
    expect(
      requestErrorResponses[500].safeParse({ error: 'internal_error', message: 'boom' }).success,
    ).toBe(false)
  })
})

describe('idempotencyKeySchema', () => {
  it('accepts a UUID and any visible ASCII key up to the maximum length', () => {
    expect(idempotencyKeySchema.safeParse('6f1c2a4e-8b0d-4c3e-9a57-2b8e1d0f4c11').success).toBe(
      true,
    )
    expect(idempotencyKeySchema.safeParse('retry:build#1~').success).toBe(true)
    expect(idempotencyKeySchema.safeParse('k'.repeat(IDEMPOTENCY_KEY_MAX_LENGTH)).success).toBe(
      true,
    )
  })

  it('refuses an empty or too long key, spaces, control and non-ASCII characters', () => {
    for (const key of ['', 'k'.repeat(IDEMPOTENCY_KEY_MAX_LENGTH + 1), 'a, b', 'tab\tkey', 'clé']) {
      expect(idempotencyKeySchema.safeParse(key).success, JSON.stringify(key)).toBe(false)
    }
  })
})
