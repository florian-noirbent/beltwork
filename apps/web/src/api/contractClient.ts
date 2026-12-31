import {
  apiErrorResponseSchema,
  IDEMPOTENCY_KEY_HEADER,
  requestErrorResponses,
  type RouteContract,
  type RouteSuccessResponse,
} from '@beltwork/contracts'
import type { z } from 'zod'
import { apiFetch } from './apiFetch'
import { ApiContractError, ApiRequestError } from './errors'
import { parseFromApi } from './parseFromApi'

/**
 * HTTP client of the web app, driven by the route contracts of `@beltwork/contracts`. The web app
 * never uses a body it has not parsed with its contract.
 *
 * - A declared error status throws an `ApiRequestError` with the envelope's code. An undeclared
 *   `5xx` (a proxy's `502`) throws one with no code.
 * - Anything else that breaks the contract throws an `ApiContractError`, also written to the
 *   console, because callers show their usual failure state for it.
 * - A field the contract does not know is dropped (`parseFromApi`).
 * - A network failure rejects with the error of `fetch`.
 *
 * An `idempotent` route is sent with an `Idempotency-Key`, and sent again with the same key when
 * the API's answer may be lost. The API runs the command at most once per key.
 */

/** Before each new attempt of an idempotent command, in milliseconds. */
export const IDEMPOTENT_RETRY_DELAYS_MS: readonly number[] = [500, 2_000]

/** Statuses of a proxy in front of the API that may have lost the API's answer. */
const RETRIABLE_STATUSES: ReadonlySet<number> = new Set([502, 503, 504])

type RouteCallInput<
  Route extends RouteContract,
  Input extends 'params' | 'query' | 'body',
> = Route extends { readonly [Key in Input]: infer Schema extends z.ZodType }
  ? { [Key in Input]: z.input<Schema> }
  : { [Key in Input]?: never }

/** On an `idempotent` route, an optional key to send the key of an earlier call again. */
type RouteCallIdempotencyKey<Route extends RouteContract> = Route extends {
  readonly idempotent: true
}
  ? { idempotencyKey?: string }
  : { idempotencyKey?: never }

/** Gives the call up: `fetch` then rejects with the reason of the abort. */
type RouteCallSignal = { signal?: AbortSignal }

/** Typed by the input side of the schemas: what the API accepts before its own parsing. */
type RouteCallInputs<Route extends RouteContract> = RouteCallInput<Route, 'params'> &
  RouteCallInput<Route, 'query'> &
  RouteCallInput<Route, 'body'> &
  RouteCallIdempotencyKey<Route> &
  RouteCallSignal

type RouteCallArguments<Route extends RouteContract> =
  Record<string, never> extends RouteCallInputs<Route>
    ? [inputs?: RouteCallInputs<Route>]
    : [inputs: RouteCallInputs<Route>]

export async function callRoute<Route extends RouteContract>(
  route: Route,
  ...[inputs]: RouteCallArguments<Route>
): Promise<RouteSuccessResponse<Route>> {
  const { params, query, body, idempotencyKey, signal } = (inputs ?? {}) as {
    params?: Readonly<Record<string, string>>
    query?: Readonly<Record<string, string | undefined>>
    body?: unknown
    idempotencyKey?: string
    signal?: AbortSignal
  }

  const headers = new Headers()
  if (typeof body !== 'undefined') {
    headers.set('content-type', 'application/json')
  }
  if (route.idempotent) {
    headers.set(IDEMPOTENCY_KEY_HEADER, idempotencyKey ?? newIdempotencyKey())
  }

  const send = () =>
    apiFetch(`${buildPath(route.path, params)}${buildQuery(query)}`, {
      method: route.method,
      headers,
      body: typeof body === 'undefined' ? undefined : JSON.stringify(body),
      signal,
    })
  const response = route.idempotent ? await sendWithRetries(send) : await send()

  try {
    return await readResponse(route, response)
  } catch (error) {
    if (error instanceof ApiContractError) {
      console.error(error)
    }

    throw error
  }
}

/** Only for an idempotent command, whose attempts all carry one key. */
async function sendWithRetries(send: () => Promise<Response>): Promise<Response> {
  for (const delayMs of IDEMPOTENT_RETRY_DELAYS_MS) {
    try {
      const response = await send()
      if (!RETRIABLE_STATUSES.has(response.status)) {
        return response
      }
    } catch {
      // A network failure: the API may or may not have run the command. The key makes the next
      // attempt safe either way.
    }
    await new Promise((resolve) => setTimeout(resolve, delayMs))
  }
  return send()
}

/**
 * 128 random bits in hexadecimal. `crypto.randomUUID` does not exist on a page served over plain
 * HTTP from a LAN address, `crypto.getRandomValues` does.
 */
export function newIdempotencyKey(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16))
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')
}

async function readResponse<Route extends RouteContract>(
  route: Route,
  response: Response,
): Promise<RouteSuccessResponse<Route>> {
  const { status } = response
  const schemas = declaredResponseSchemas(route, status)
  if (schemas.length === 0) {
    if (status >= 500) {
      throw new ApiRequestError(route, status, null)
    }

    throw new ApiContractError(route, status, [
      customIssue(`status ${status} is not declared by the route contract`),
    ])
  }

  if (status === 304) {
    throw new ApiContractError(route, status, [
      customIssue('304 Not Modified has no body: callRoute sends no conditional request'),
    ])
  }

  const json = await readJson(response)
  if (!json.ok) {
    throw new ApiContractError(route, status, [customIssue('the body is not JSON')])
  }

  const parsed = parseWithFirstMatch(schemas, json.value)
  if (!parsed.success) {
    throw new ApiContractError(route, status, parsed.issues)
  }

  if (status !== 200) {
    const envelope = apiErrorResponseSchema.safeParse(parsed.data)
    throw new ApiRequestError(
      route,
      status,
      envelope.success ? envelope.data.error : null,
      parsed.data,
    )
  }

  // A `200` has no request-level schema, so the data was parsed by the route's own `200` schema.
  return parsed.data as RouteSuccessResponse<Route>
}

/**
 * The route's own schema first, then, for an error status, the one of `requestErrorResponses`. A
 * `2xx` other than `200` has none, since every route answers success with `200`.
 */
function declaredResponseSchemas(route: RouteContract, status: number): z.ZodType[] {
  const requestErrorSchema =
    status >= 400
      ? (requestErrorResponses as Partial<Record<number, z.ZodType>>)[status]
      : undefined

  return [route.responses[status], requestErrorSchema].filter(
    (schema): schema is z.ZodType => typeof schema !== 'undefined',
  )
}

function parseWithFirstMatch(
  schemas: readonly z.ZodType[],
  value: unknown,
): { success: true; data: unknown } | { success: false; issues: z.core.$ZodIssue[] } {
  let firstIssues: z.core.$ZodIssue[] | undefined
  for (const schema of schemas) {
    const result = parseFromApi(schema, value)
    if (result.success) {
      return { success: true, data: result.data }
    }

    firstIssues ??= result.error.issues
  }

  return { success: false, issues: firstIssues ?? [] }
}

async function readJson(response: Response): Promise<{ ok: true; value: unknown } | { ok: false }> {
  const text = await response.text()
  try {
    return { ok: true, value: JSON.parse(text) as unknown }
  } catch {
    return { ok: false }
  }
}

function customIssue(message: string): z.core.$ZodIssue {
  return { code: 'custom', path: [], message, input: undefined }
}

function buildPath(path: string, params: Readonly<Record<string, string>> = {}): string {
  return path.replace(/:([A-Za-z0-9_]+)/g, (_match, name: string) => {
    const value = params[name]
    if (typeof value === 'undefined') {
      throw new Error(`Missing path parameter "${name}" for ${path}`)
    }

    return encodeURIComponent(value)
  })
}

/** Leaves out the parameters that are `undefined`. */
function buildQuery(query: Readonly<Record<string, string | undefined>> = {}): string {
  const searchParams = new URLSearchParams()
  for (const [name, value] of Object.entries(query)) {
    if (typeof value !== 'undefined') {
      searchParams.set(name, value)
    }
  }

  return searchParams.size > 0 ? `?${searchParams.toString()}` : ''
}
