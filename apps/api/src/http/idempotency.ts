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
 * The `Idempotency-Key` header of the `idempotent` routes. The response is stored in the command's
 * own transaction (`settleStationOfPlayerIdempotently`). The header is optional.
 */

/** `null` when the request sent no key, `undefined` on a route that is not `idempotent`. */
export type IdempotencyInput<Route extends RouteContract> = Route extends {
  readonly idempotent: true
}
  ? IdempotentRequest<RouteSuccessResponse<Route>> | null
  : undefined

type IdempotencyKeyParseResult =
  { success: true; key: string | null } | { success: false; details: ApiErrorDetail[] }

/** The issues of an invalid key have the path `["headers", "idempotency-key"]`. */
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
      // Returned as stored, not as parsed: parsing would put its keys in the schema's order, and
      // the replay would not send the same text.
      return stored as RouteSuccessResponse<Route>
    },
  }
}

/**
 * The SHA-256 of the canonical JSON of the route and the parsed inputs, so the order of keys and
 * the fields that the schemas drop do not matter.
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

/** `JSON.stringify` with the keys of every object sorted. */
export function canonicalJson(value: unknown): string {
  return JSON.stringify(value, (_key, nested: unknown) => {
    if (nested === null || typeof nested !== 'object' || Array.isArray(nested)) {
      return nested
    }
    const entries = Object.entries(nested).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    return Object.fromEntries(entries)
  })
}

function routeName(route: RouteContract): string {
  return `${route.method} ${route.path}`
}
