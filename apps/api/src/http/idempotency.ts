import {
  IDEMPOTENCY_KEY_HEADER,
  idempotencyKeySchema,
  type ApiErrorDetail,
  type RouteContract,
  type RouteInputs,
  type RouteSuccessResponse,
} from '@beltwork/contracts'
import { createHash } from 'node:crypto'
import type { IncomingHttpHeaders } from 'node:http'
import type { IdempotentRequest } from '../application/idempotent-command.js'
import { toErrorDetails } from './validation.js'

/**
 * The `Idempotency-Key` header of the routes whose contract is `idempotent` (roadmap item
 * `P1-10`). `registerContractRoute` reads it after the session and beside the other inputs, and
 * hands the command an `IdempotentRequest`: the key, the route, a fingerprint of the request and
 * the check of a stored response. The application layer stores the response under the key in the
 * command's own transaction (`settleStationOfPlayerIdempotently`).
 *
 * The header is optional: without it the command runs as before. It is ignored on a route that
 * is not `idempotent`.
 */

/**
 * The idempotency input of a route's handler: the request's key, or `null` when it sent none, on
 * an `idempotent` route, and `undefined` on any other.
 */
export type IdempotencyInput<Route extends RouteContract> = Route extends {
  readonly idempotent: true
}
  ? IdempotentRequest<RouteSuccessResponse<Route>> | null
  : undefined

/** Result of reading the key of a request. */
export type IdempotencyKeyParseResult =
  { success: true; key: string | null } | { success: false; details: ApiErrorDetail[] }

/**
 * Reads the `Idempotency-Key` header and checks it with `idempotencyKeySchema`. The issues of an
 * invalid key have the path `["headers", "idempotency-key"]`.
 *
 * @param headers Headers of the request.
 * @returns The key, `null` when the header is absent, or the issues of an invalid key.
 */
export function readIdempotencyKey(headers: IncomingHttpHeaders): IdempotencyKeyParseResult {
  const raw = headers[IDEMPOTENCY_KEY_HEADER]
  if (raw === undefined) {
    return { success: true, key: null }
  }

  const result = idempotencyKeySchema.safeParse(raw)
  if (result.success) {
    return { success: true, key: result.data }
  }
  return {
    success: false,
    details: toErrorDetails(
      result.error.issues.map((issue) => ({
        ...issue,
        path: ['headers', IDEMPOTENCY_KEY_HEADER, ...issue.path],
      })),
    ),
  }
}

/**
 * Builds the idempotent request of a route call: the key, the route as `"<METHOD> <path>"`, the
 * fingerprint of {@link idempotentRequestHash}, and a check of a stored response with the
 * contract's `200` schema, which returns the stored value unchanged.
 *
 * @param route Contract of the route, `idempotent`.
 * @param key The key the request sent.
 * @param inputs The parsed inputs of the request.
 * @returns The idempotent request.
 */
export function idempotentRequest<Route extends RouteContract>(
  route: Route,
  key: string,
  inputs: RouteInputs<Route>,
): IdempotentRequest<RouteSuccessResponse<Route>> {
  const successSchema = route.responses[200]
  if (!successSchema) {
    throw new Error(`${routeName(route)} declares no 200 response`)
  }

  return {
    key,
    route: routeName(route),
    requestHash: idempotentRequestHash(route, inputs),
    parseResponse: (stored) => {
      successSchema.parse(stored)
      // The stored value is the JSON body sent the first time, and a `200` schema describes that
      // body without transforming it, so a value it accepts is the response. It is returned as
      // stored, not as parsed, because parsing would put its keys in the schema's order and the
      // replay would not send the same text.
      return stored as RouteSuccessResponse<Route>
    },
  }
}

/**
 * Fingerprint of a request: the SHA-256, in hex, of the canonical JSON of the route and of the
 * parsed path parameters, query and body. Two requests with the same inputs have the same
 * fingerprint, whatever the order of their keys or the fields the schemas drop; a request to
 * another route, or with another value, has another one.
 *
 * @param route Contract of the route.
 * @param inputs The parsed inputs of the request.
 * @returns 64 hexadecimal characters.
 */
export function idempotentRequestHash(
  route: RouteContract,
  inputs: { readonly params: unknown; readonly query: unknown; readonly body: unknown },
): string {
  const fingerprint = canonicalJson({
    route: routeName(route),
    params: inputs.params,
    query: inputs.query,
    body: inputs.body,
  })
  return createHash('sha256').update(fingerprint).digest('hex')
}

/**
 * JSON text of a value with the keys of every object sorted, so that two objects with the same
 * entries give the same text whatever the order their keys were written in. Like
 * `JSON.stringify`, it leaves out object fields that are `undefined` and writes `null` for an
 * `undefined` array item.
 *
 * @param value A value made of objects, arrays, strings, numbers, booleans and `null`.
 * @returns The canonical JSON text.
 */
export function canonicalJson(value: unknown): string {
  return JSON.stringify(value, (_key, nested: unknown) => {
    if (nested === null || typeof nested !== 'object' || Array.isArray(nested)) {
      return nested
    }
    const entries = Object.entries(nested).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    return Object.fromEntries(entries)
  })
}

/**
 * Name of a route as stored with a key.
 *
 * @param route Contract of the route.
 * @returns `"<METHOD> <path pattern>"`.
 */
function routeName(route: RouteContract): string {
  return `${route.method} ${route.path}`
}
