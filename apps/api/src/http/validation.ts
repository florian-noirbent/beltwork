import {
  INVALID_PAYLOAD_ERROR_CODE,
  type ApiErrorDetail,
  type invalidPayloadErrorSchema,
  type RouteContract,
  type RouteInputs,
} from '@beltwork/contracts'
import type { z } from 'zod'

/** Body of a `400 invalid_payload` response. */
export type InvalidPayloadError = z.infer<typeof invalidPayloadErrorSchema>

/** Result of validating the request inputs of a route against its contract. */
export type InputParseResult<Output> =
  | { success: true; data: Output }
  | { success: false; details: ApiErrorDetail[] }

/**
 * The inputs a contract can declare, in the order they are validated. The `details` of a
 * `400 invalid_payload` list the issues of each invalid input in this order.
 */
export const ROUTE_INPUT_ORDER = ['params', 'query', 'body'] as const

/** Raw inputs of a request, as Fastify parsed them. */
export type RawRequestInputs = Record<(typeof ROUTE_INPUT_ORDER)[number], unknown>

/**
 * Validates the inputs a route contract declares (path parameters, then query, then body) with
 * the contract's schemas. Every declared input is checked, so the issues of all invalid inputs
 * are reported together. An input the contract does not declare is left out (`undefined`), even
 * when the client sent one.
 *
 * @param route Contract of the route.
 * @param request Raw inputs of the request.
 * @returns The parsed inputs, or the issues of every invalid input as error details.
 */
export function parseRouteInputs<Route extends RouteContract>(
  route: Route,
  request: RawRequestInputs,
): InputParseResult<RouteInputs<Route>> {
  const inputs: Partial<Record<keyof RawRequestInputs, unknown>> = {}
  const details: ApiErrorDetail[] = []

  for (const input of ROUTE_INPUT_ORDER) {
    const schema = route[input]
    if (!schema) {
      continue
    }

    const result = schema.safeParse(request[input])
    if (result.success) {
      inputs[input] = result.data
    } else {
      details.push(...toErrorDetails(result.error.issues))
    }
  }

  if (details.length > 0) {
    return { success: false, details }
  }

  // Each declared input was parsed with its own schema, which is what `RouteInputs` describes.
  return { success: true, data: inputs as RouteInputs<Route> }
}

/**
 * Turns Zod issues into error details. Issues keep every key and their key order; only symbol
 * path segments, which JSON cannot carry, are written as strings.
 *
 * @param issues Issues of a failed parse.
 * @returns Details for the error envelope.
 */
export function toErrorDetails(issues: readonly z.core.$ZodIssue[]): ApiErrorDetail[] {
  return issues.map((issue) => ({
    ...issue,
    path: issue.path.map((segment) => (typeof segment === 'symbol' ? String(segment) : segment)),
  }))
}

/**
 * Builds the `400 invalid_payload` body.
 *
 * @param details Every issue found in the request.
 * @returns Error envelope with the `invalid_payload` code.
 */
export function invalidPayload(details: ApiErrorDetail[]): InvalidPayloadError {
  return { error: INVALID_PAYLOAD_ERROR_CODE, details }
}
