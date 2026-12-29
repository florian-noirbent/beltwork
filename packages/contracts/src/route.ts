import type { z } from 'zod'

type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'

/**
 * The request budgets of the rate limit, counted per client. Every state-changing route and every
 * `stream` route names one.
 *
 * - `auth`: sign in, create players or change credentials.
 * - `trade`: the quotes and the trip commit (ADR-0013).
 * - `write`: every other route that changes state.
 * - `email`: every route that sends an email.
 * - `stream`: the opening of the live update stream.
 */
export const RATE_LIMIT_BUDGETS = ['auth', 'trade', 'write', 'email', 'report', 'stream'] as const

export type RateLimitBudget = (typeof RATE_LIMIT_BUDGETS)[number]

/**
 * The contract of one route.
 *
 * - `params`, `query` and `body` are checked in that order, and all their issues go into one `400
 *   invalid_payload`.
 * - `responses` lists every status the route itself sends. Errors that any request can get are in
 *   `requestErrorResponses`.
 * - `idempotent` marks a command that reads the `Idempotency-Key` header: a repeated request gets
 *   the first response again. Such a route declares `422 idempotency_key_reused` and `400
 *   invalid_payload`.
 * - `rateLimit` names the budget the route draws on. A route declares `429 rate_limited` if and
 *   only if it names one.
 * - `stream` marks a `GET` route that answers a Server-Sent Events stream. The API checks its
 *   `Origin` header like that of a state-changing request.
 */
export type RouteContract = {
  readonly method: HttpMethod
  readonly path: string
  readonly summary: string
  readonly params?: z.ZodType
  readonly query?: z.ZodType
  readonly body?: z.ZodType
  readonly responses: Readonly<Record<number, z.ZodType>>
  readonly idempotent?: true
  readonly rateLimit?: RateLimitBudget
  readonly stream?: true
}

/** The shape Fastify expects as `RouteGeneric['Reply']`. */
export type RouteResponses<Route extends RouteContract> = {
  [Status in keyof Route['responses']]: z.infer<Route['responses'][Status]>
}

export type RouteSuccessResponse<Route extends RouteContract> = Route['responses'] extends {
  readonly 200: infer Schema extends z.ZodType
}
  ? z.infer<Schema>
  : never

type DeclaredInput<
  Route extends RouteContract,
  Input extends 'params' | 'query' | 'body',
> = Route extends { readonly [Key in Input]: infer Schema extends z.ZodType }
  ? z.output<Schema>
  : undefined

/** An input the route does not read is `undefined`. */
export type RouteInputs<Route extends RouteContract> = {
  params: DeclaredInput<Route, 'params'>
  query: DeclaredInput<Route, 'query'>
  body: DeclaredInput<Route, 'body'>
}
