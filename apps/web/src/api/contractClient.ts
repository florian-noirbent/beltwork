import {
  apiErrorResponseSchema,
  IDEMPOTENCY_KEY_HEADER,
  requestErrorResponses,
  type RouteContract,
  type RouteSuccessResponse,
} from '@beltwork/contracts'
import type { z } from 'zod'
import { resolveApiBaseUrl } from './apiUrl'
import { ApiContractError, ApiRequestError } from './errors'

/**
 * HTTP client of the web app, driven by the route contracts of `@beltwork/contracts`.
 *
 * `callRoute(route, inputs)` sends the request a contract describes and checks the response
 * against the same contract, so the web app never trusts a body it has not parsed:
 *
 * - `200`: the body is parsed with the contract's `200` schema and returned, typed by it.
 * - Another status the contract declares, or one of `requestErrorResponses` (the errors any
 *   request can get): the body is parsed with the route's schema for that status, or else with
 *   the request-level one, and the call throws an `ApiRequestError` that carries the status, the
 *   envelope's error code and the parsed body (with its `details`, if any).
 * - `304`: the call throws an `ApiContractError`, even on a route that declares it. `callRoute`
 *   sends no `If-None-Match`, so the browser answers a revalidated request from its HTTP cache
 *   as a `200`; a `304` that reaches this code has no body to return.
 * - A `5xx` status no contract declares (a proxy's `502`, a gateway timeout): the API did not
 *   answer, so the call throws an `ApiRequestError` with no code.
 * - Any other case (a body that fails its schema, a body that is not JSON, any other undeclared
 *   status): the call throws an `ApiContractError` with the issues found. The response is not
 *   used. The error is also written to the console, because callers show their usual failure
 *   state for it and a disagreement on the wire format would otherwise leave no trace.
 *
 * A network failure rejects with the error of `fetch`, unchanged.
 *
 * A route whose contract is `idempotent` (a station or mining command) is sent with an
 * `Idempotency-Key` header: the caller's `idempotencyKey`, or a new random key for the call. If
 * the request fails on the network or gets a `502`, `503` or `504` (a proxy that lost the API's
 * answer), the call sends it again with the same key, after each delay of
 * `IDEMPOTENT_RETRY_DELAYS_MS`. The API runs the command at most once per key and answers a
 * repeated request with the first response, so a command whose response was lost is neither lost
 * nor run twice. The outcome of the last attempt is handled as above. Other routes are sent once.
 */

/** Waits before each new attempt of an idempotent command, in milliseconds. */
export const IDEMPOTENT_RETRY_DELAYS_MS: readonly number[] = [500, 2_000]

/** Statuses of a proxy in front of the API that may have lost the API's answer. */
const RETRIABLE_STATUSES: ReadonlySet<number> = new Set([502, 503, 504])

/**
 * One request input of a route call: required with the schema's input type when the contract
 * declares that input, otherwise absent.
 */
type RouteCallInput<
  Route extends RouteContract,
  Input extends 'params' | 'query' | 'body',
> = Route extends { readonly [Key in Input]: infer Schema extends z.ZodType }
  ? { [Key in Input]: z.input<Schema> }
  : { [Key in Input]?: never }

/**
 * The idempotency key of a call: an optional `idempotencyKey` on an `idempotent` route, to send
 * the key of an earlier call again, and nothing on any other route.
 */
type RouteCallIdempotencyKey<Route extends RouteContract> = Route extends {
  readonly idempotent: true
}
  ? { idempotencyKey?: string }
  : { idempotencyKey?: never }

/**
 * Inputs of a route call: the path parameters, query string and body the contract declares, typed
 * by the input side of their schemas (what the API accepts before its own parsing), and the
 * idempotency key of an `idempotent` route.
 */
export type RouteCallInputs<Route extends RouteContract> = RouteCallInput<Route, 'params'> &
  RouteCallInput<Route, 'query'> &
  RouteCallInput<Route, 'body'> &
  RouteCallIdempotencyKey<Route>

/** The inputs argument of `callRoute`: optional only for a route that declares no input. */
type RouteCallArguments<Route extends RouteContract> =
  Record<string, never> extends RouteCallInputs<Route>
    ? [inputs?: RouteCallInputs<Route>]
    : [inputs: RouteCallInputs<Route>]

/**
 * Base URL of the API, from `VITE_API_URL` at build time (`resolveApiBaseUrl`).
 *
 * @returns The configured URL, the local API when it is not set, or an empty string when the API
 *   is on the web app's own origin.
 */
export function apiBaseUrl(): string {
  return resolveApiBaseUrl(import.meta.env.VITE_API_URL)
}

/**
 * Calls a route of the API and returns its parsed `200` body.
 *
 * @param route The route contract, for example `apiRoutes.station.getStation`.
 * @param inputs The path parameters, query string and body the contract declares.
 * @returns The `200` body, parsed with the contract's schema.
 * @throws ApiRequestError When the API answers with an error the contracts declare, or with an
 *   undeclared `5xx`.
 * @throws ApiContractError When the response does not match the contract.
 */
export async function callRoute<Route extends RouteContract>(
  route: Route,
  ...[inputs]: RouteCallArguments<Route>
): Promise<RouteSuccessResponse<Route>> {
  const { params, query, body, idempotencyKey } = (inputs ?? {}) as {
    params?: Readonly<Record<string, string>>
    query?: Readonly<Record<string, string | undefined>>
    body?: unknown
    idempotencyKey?: string
  }

  const headers = new Headers()
  if (typeof body !== 'undefined') {
    headers.set('content-type', 'application/json')
  }
  if (route.idempotent) {
    headers.set(IDEMPOTENCY_KEY_HEADER, idempotencyKey ?? newIdempotencyKey())
  }

  const send = () =>
    fetch(`${apiBaseUrl()}${buildPath(route.path, params)}${buildQuery(query)}`, {
      method: route.method,
      credentials: 'include',
      headers,
      body: typeof body === 'undefined' ? undefined : JSON.stringify(body),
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

/**
 * Sends a request, and again after each delay of `IDEMPOTENT_RETRY_DELAYS_MS` while it fails on
 * the network or gets a status of `RETRIABLE_STATUSES`. Only for an idempotent command, whose
 * attempts all carry one key.
 *
 * @param send Sends the request once.
 * @returns The response of the first attempt that got one outside `RETRIABLE_STATUSES`, or of
 *   the last attempt.
 * @throws The error of `fetch` when the last attempt fails on the network.
 */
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
 * A new idempotency key: 128 random bits as 32 hexadecimal characters. It is built with
 * `crypto.getRandomValues`, which, unlike `crypto.randomUUID`, also exists on a page served over
 * plain HTTP from a LAN address.
 *
 * @returns The key.
 */
export function newIdempotencyKey(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16))
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')
}

/**
 * Checks a response against the route contract.
 *
 * @param route The contract of the route that was called.
 * @param response The response of the API.
 * @returns The parsed `200` body.
 * @throws ApiRequestError For a declared error status, or an undeclared `5xx`.
 * @throws ApiContractError For a response that breaks the contract.
 */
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

  // A `200` has no request-level schema, so the data was parsed by the route's own `200` schema
  // and has the type that schema infers.
  return parsed.data as RouteSuccessResponse<Route>
}

/**
 * Lists the schemas a body sent with a status may match: the route's own, then, for an error
 * status, the one of `requestErrorResponses` (errors any request can get, such as a `404
 * not_found` on a route that also declares its own `404`). A `2xx` other than `200` has none,
 * since every route answers success with `200`.
 *
 * @param route The contract of the route that was called.
 * @param status The HTTP status of the response.
 * @returns The schemas, in the order they are tried; empty when the status is not declared.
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

/**
 * Parses a value with the first schema it matches.
 *
 * @param schemas The schemas to try, in order. At least one.
 * @param value The value to parse.
 * @returns The parsed data, or the issues of the first schema when none matches.
 */
function parseWithFirstMatch(
  schemas: readonly z.ZodType[],
  value: unknown,
): { success: true; data: unknown } | { success: false; issues: z.core.$ZodIssue[] } {
  let firstIssues: z.core.$ZodIssue[] | undefined
  for (const schema of schemas) {
    const result = schema.safeParse(value)
    if (result.success) {
      return { success: true, data: result.data }
    }

    firstIssues ??= result.error.issues
  }

  return { success: false, issues: firstIssues ?? [] }
}

/**
 * Reads a response body as JSON.
 *
 * @param response The response to read.
 * @returns The parsed value, or `ok: false` when the body is empty or not JSON.
 */
async function readJson(response: Response): Promise<{ ok: true; value: unknown } | { ok: false }> {
  const text = await response.text()
  try {
    return { ok: true, value: JSON.parse(text) as unknown }
  } catch {
    return { ok: false }
  }
}

/**
 * Builds the issue of a response that could not be checked against its schema.
 *
 * @param message What is wrong with the response.
 * @returns A custom Zod issue about the whole body.
 */
function customIssue(message: string): z.core.$ZodIssue {
  return { code: 'custom', path: [], message, input: undefined }
}

/**
 * Fills the parameters of a contract path (`/v1/asteroids/:id/scan`) with encoded values.
 *
 * @param path The contract path, in the Fastify syntax.
 * @param params The value of each parameter.
 * @returns The path to request.
 */
function buildPath(path: string, params: Readonly<Record<string, string>> = {}): string {
  return path.replace(/:([A-Za-z0-9_]+)/g, (_match, name: string) => {
    const value = params[name]
    if (typeof value === 'undefined') {
      throw new Error(`Missing path parameter "${name}" for ${path}`)
    }

    return encodeURIComponent(value)
  })
}

/**
 * Builds the query string of a request, leaving out parameters that are `undefined`.
 *
 * @param query The value of each parameter.
 * @returns `?` followed by the encoded parameters, or an empty string when there are none.
 */
function buildQuery(query: Readonly<Record<string, string | undefined>> = {}): string {
  const searchParams = new URLSearchParams()
  for (const [name, value] of Object.entries(query)) {
    if (typeof value !== 'undefined') {
      searchParams.set(name, value)
    }
  }

  return searchParams.size > 0 ? `?${searchParams.toString()}` : ''
}
