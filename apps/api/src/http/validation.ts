import type { ApiErrorDetail, RouteContract, RouteInputs } from '@beltwork/contracts'
import type { z } from 'zod'

type InputParseResult<Output> =
  { success: true; data: Output } | { success: false; details: ApiErrorDetail[] }

/** The order of validation, and of the issues in the `details` of a `400 invalid_payload`. */
const ROUTE_INPUT_ORDER = ['params', 'query', 'body'] as const

type RawRequestInputs = Record<(typeof ROUTE_INPUT_ORDER)[number], unknown>

/**
 * Checks every declared input, so all issues are reported together. An input the contract does not
 * declare is `undefined`, even when the client sent one.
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

/** Symbol path segments, which JSON cannot carry, are written as strings. */
export function toErrorDetails(issues: readonly z.core.$ZodIssue[]): ApiErrorDetail[] {
  return issues.map((issue) => ({
    ...issue,
    path: issue.path.map((segment) => (typeof segment === 'symbol' ? String(segment) : segment)),
  }))
}
