import type { z } from 'zod'

/** HTTP methods used by the API. */
export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'

/**
 * The contract of one route: where it is served, the schema of each input it reads, and the
 * schema of the body it sends for each status code.
 *
 * - `path` uses the Fastify syntax for parameters (`/v1/asteroids/:id/scan`).
 * - `params`, `query` and `body` are present only when the route reads that input. A route that
 *   reads none of them ignores whatever the client sends. The API checks the declared inputs in
 *   that order (params, query, body) and answers one `400 invalid_payload` whose `details` hold
 *   the issues of every invalid input, in the same order.
 * - `responses` lists every status the route itself sends. Success is always `200`. The only
 *   other status below `400` is `304 Not Modified`, which a `GET` route may declare when it
 *   answers conditional requests (`If-None-Match`); its schema is `notModifiedResponseSchema`,
 *   because a `304` has no body. Errors raised before the handler runs
 *   (an unknown route, a malformed JSON body) and unexpected `500 internal_error` failures are
 *   not part of a route contract: every request can get them, and `requestErrorResponses`
 *   declares them once.
 * - `idempotent: true` marks a command that a client may retry safely. It reads the optional
 *   `Idempotency-Key` header (`IDEMPOTENCY_KEY_HEADER`, checked with `idempotencyKeySchema`): a
 *   request that repeats a key the player already used with the same request gets the response
 *   of the first one again, without running the command a second time, and a key used with
 *   another request answers `422 idempotency_key_reused`. Such a route declares that `422`
 *   (`idempotencyKeyReusedErrorSchema`) and `400 invalid_payload`, which an invalid key answers.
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
}

/**
 * Status code to response body type of a route, for example `{ 200: StationSnapshotResponse;
 * 401: { error: 'unauthorized' } }`. This is the shape Fastify expects as `RouteGeneric['Reply']`.
 */
export type RouteResponses<Route extends RouteContract> = {
  [Status in keyof Route['responses']]: z.infer<Route['responses'][Status]>
}

/** Union of every response body type of a route, success and errors. */
export type RouteResponse<Route extends RouteContract> =
  RouteResponses<Route>[keyof RouteResponses<Route>]

/** Body type of the `200` response of a route: what a handler returns when it succeeds. */
export type RouteSuccessResponse<Route extends RouteContract> = Route['responses'] extends {
  readonly 200: infer Schema extends z.ZodType
}
  ? z.infer<Schema>
  : never

/** Parsed type of one input of a route, or `undefined` when the route does not read it. */
type DeclaredInput<
  Route extends RouteContract,
  Input extends 'params' | 'query' | 'body',
> = Route extends { readonly [Key in Input]: infer Schema extends z.ZodType }
  ? z.output<Schema>
  : undefined

/**
 * Parsed inputs of a route, for example `{ params: { buildingId: string }; query: undefined;
 * body: { action: 'upgrade' } }`. An input the route does not read is `undefined`.
 */
export type RouteInputs<Route extends RouteContract> = {
  params: DeclaredInput<Route, 'params'>
  query: DeclaredInput<Route, 'query'>
  body: DeclaredInput<Route, 'body'>
}
