import { z } from 'zod'

/**
 * One entry of `details` in an error response. Validation errors carry the Zod issues of the
 * rejected input, which always have a `message` and usually a `code` and a `path`. Other keys
 * that Zod adds for some issue kinds (such as `expected`, `values` or `format`) are kept.
 */
export const apiErrorDetailSchema = z.looseObject({
  message: z.string(),
  code: z.string().optional(),
  path: z.array(z.union([z.string(), z.number()])).optional(),
})

export type ApiErrorDetail = z.infer<typeof apiErrorDetailSchema>

/**
 * Every error code the API sends in the envelope. Route contracts pick the codes of each status
 * from this list (`apiErrorSchema`), so a new code is added here first, with its status in
 * `API_ERROR_STATUS`.
 *
 * The last seven codes belong to no route contract: the API sends them for errors raised outside
 * a handler (`origin_not_allowed` for a state-changing request from a browser origin the API does
 * not serve, `not_found`, `unsupported_media_type`, `payload_too_large`, and `request_timeout`
 * and `request_header_too_large` for a request the HTTP server cannot read) and for unexpected
 * failures (`internal_error`). See `requestErrorResponses`. `rate_limited`, before them, is
 * declared by the contracts of the rate-limited routes, but no handler sends it: the API's
 * rate-limit hook does, before the handler runs. See `rateLimitedErrorSchema`.
 */
export const API_ERROR_CODES = [
  'invalid_payload',
  'unauthorized',
  'invalid_credentials',
  'invalid_google_token',
  'google_email_not_verified',
  'player_not_found',
  'google_identity_in_use',
  'email_already_used',
  'station_not_found',
  'unsupported_building_type',
  'invalid_slot_index',
  'slot_occupied',
  'building_type_already_exists',
  'building_not_found',
  'building_already_upgrading',
  'max_level_reached',
  'life_support_level_too_low',
  'prerequisite_not_met',
  'construction_queue_full',
  'insufficient_resources',
  'construction_not_running',
  'blueprint_not_found',
  'blueprint_not_runnable_in_building',
  'building_under_construction',
  'building_level_too_low',
  'invalid_batch_count',
  'factory_job_not_found',
  'asteroid_not_found',
  'asteroid_exhausted',
  'scanner_required',
  'out_of_range',
  'scan_required',
  'no_available_mining_rig',
  'operation_not_found',
  'operation_not_recallable',
  'storage_full',
  'insufficient_power',
  'wallet_not_found',
  'hub_not_found',
  'trade_dock_required',
  'no_free_freighter',
  'cargo_capacity_exceeded',
  'commodity_not_traded',
  'insufficient_inventory',
  'insufficient_funds',
  'hub_stock_limit',
  'zero_proceeds',
  'price_moved',
  'trip_mixed_destination',
  'contract_week_not_found',
  'contract_not_found',
  'contract_locked',
  'contract_closed',
  'contract_demand_limit',
  'cycler_out_of_reach',
  'idempotency_key_reused',
  'chat_message_refused',
  'chat_banned',
  'chat_check_unavailable',
  'chat_too_fast',
  'stream_limit_reached',
  'rate_limited',
  'origin_not_allowed',
  'not_found',
  'unsupported_media_type',
  'payload_too_large',
  'request_timeout',
  'request_header_too_large',
  'internal_error',
] as const

/** A machine-readable error code of the API, from `API_ERROR_CODES`. */
export type ApiErrorCode = (typeof API_ERROR_CODES)[number]

/** HTTP status of an error response. */
export type ApiErrorStatus =
  400 | 401 | 403 | 404 | 408 | 409 | 413 | 415 | 422 | 429 | 431 | 500 | 503

/**
 * The HTTP status of each error code. A code always answers with the same status, whatever the
 * route, and route contracts declare each code under this status (checked by `routes.test.ts`).
 * The API's error handler reads the status from here.
 *
 * The `satisfies` clause makes the table exhaustive: a code added to `API_ERROR_CODES` without a
 * status here, or a status here for a code that does not exist, fails to compile.
 */
export const API_ERROR_STATUS = {
  invalid_payload: 400,
  unsupported_building_type: 400,
  invalid_slot_index: 400,
  invalid_batch_count: 400,
  unauthorized: 401,
  invalid_credentials: 401,
  invalid_google_token: 401,
  google_email_not_verified: 401,
  origin_not_allowed: 403,
  player_not_found: 404,
  station_not_found: 404,
  building_not_found: 404,
  blueprint_not_found: 404,
  factory_job_not_found: 404,
  asteroid_not_found: 404,
  operation_not_found: 404,
  wallet_not_found: 404,
  hub_not_found: 404,
  contract_week_not_found: 404,
  contract_not_found: 404,
  not_found: 404,
  request_timeout: 408,
  google_identity_in_use: 409,
  email_already_used: 409,
  slot_occupied: 409,
  building_type_already_exists: 409,
  building_already_upgrading: 409,
  max_level_reached: 409,
  life_support_level_too_low: 409,
  prerequisite_not_met: 409,
  construction_queue_full: 409,
  insufficient_resources: 409,
  construction_not_running: 409,
  blueprint_not_runnable_in_building: 409,
  building_under_construction: 409,
  building_level_too_low: 409,
  no_available_mining_rig: 409,
  asteroid_exhausted: 409,
  scanner_required: 409,
  out_of_range: 409,
  scan_required: 409,
  operation_not_recallable: 409,
  storage_full: 409,
  insufficient_power: 409,
  trade_dock_required: 409,
  no_free_freighter: 409,
  cargo_capacity_exceeded: 409,
  commodity_not_traded: 409,
  insufficient_inventory: 409,
  insufficient_funds: 409,
  hub_stock_limit: 409,
  zero_proceeds: 409,
  price_moved: 409,
  trip_mixed_destination: 409,
  contract_locked: 409,
  contract_closed: 409,
  contract_demand_limit: 409,
  cycler_out_of_reach: 409,
  chat_message_refused: 409,
  chat_banned: 409,
  payload_too_large: 413,
  unsupported_media_type: 415,
  idempotency_key_reused: 422,
  chat_too_fast: 429,
  stream_limit_reached: 429,
  rate_limited: 429,
  request_header_too_large: 431,
  internal_error: 500,
  chat_check_unavailable: 503,
} as const satisfies Record<ApiErrorCode, ApiErrorStatus>

export const apiErrorCodeSchema = z.enum(API_ERROR_CODES)

/**
 * The error envelope that every route uses for its own errors: a stable, machine-readable code
 * in `error` and, for validation errors, the rejected issues in `details`.
 *
 * This is the general shape. Each route contract narrows `error` to the codes it can return for
 * a given status, with `apiErrorSchema` and `invalidPayloadErrorSchema`; every such body is also
 * an `ApiErrorResponse`.
 */
export const apiErrorResponseSchema = z.strictObject({
  error: apiErrorCodeSchema,
  details: z.array(apiErrorDetailSchema).optional(),
})

export type ApiErrorResponse = z.infer<typeof apiErrorResponseSchema>

/** Error code returned with status 400 when a body, path parameter or query fails validation. */
export const INVALID_PAYLOAD_ERROR_CODE = 'invalid_payload' satisfies ApiErrorCode

/**
 * The codes whose envelope always carries `details`: `invalid_payload`, with the issues of the
 * rejected input, and the trade and delivery refusals that tell the client what would be accepted
 * instead: `hub_stock_limit` (the largest quantity of each refused line), `zero_proceeds` (the sale lines that would pay nothing), `price_moved` (the
 * fresh price of every line), `contract_demand_limit` (the largest quantity each refused line's contract
 * can still take) and `cycler_out_of_reach` (the station's last instant for a delivery). The chat
 * refusals `chat_message_refused` and `chat_banned` carry the time left of the player's ban. Every
 * other code is sent without `details`.
 */
export const DETAILED_ERROR_CODES = [
  INVALID_PAYLOAD_ERROR_CODE,
  'hub_stock_limit',
  'zero_proceeds',
  'price_moved',
  'contract_demand_limit',
  'cycler_out_of_reach',
  'chat_message_refused',
  'chat_banned',
] as const satisfies readonly ApiErrorCode[]

/** A code from `DETAILED_ERROR_CODES`. */
export type DetailedErrorCode = (typeof DETAILED_ERROR_CODES)[number]

/** Error code returned with status 401 when a route that needs a session gets none. */
export const UNAUTHORIZED_ERROR_CODE = 'unauthorized' satisfies ApiErrorCode

/**
 * Error code returned with status 429 when a client sent too many requests to the routes of one
 * rate-limit budget in the current time window.
 */
export const RATE_LIMITED_ERROR_CODE = 'rate_limited' satisfies ApiErrorCode

/**
 * Error code returned with status 409 by `POST /v1/chat/messages` when the check of the text finds
 * that it does not belong in the chat (abuse, sexual content, advertising or a scam). The refusal
 * also bans the player from posting for a while. See `chatMessageRefusedErrorSchema`.
 */
export const CHAT_MESSAGE_REFUSED_ERROR_CODE = 'chat_message_refused' satisfies ApiErrorCode

/**
 * Error code returned with status 409 by `POST /v1/chat/messages` while the player is banned from
 * posting, for a message that was refused before. See `chatBannedErrorSchema`.
 */
export const CHAT_BANNED_ERROR_CODE = 'chat_banned' satisfies ApiErrorCode

/**
 * Error code returned with status 503 by `POST /v1/chat/messages` when the text could not be
 * checked. The message was not posted, and sending it again later may work.
 */
export const CHAT_CHECK_UNAVAILABLE_ERROR_CODE = 'chat_check_unavailable' satisfies ApiErrorCode

/**
 * Error code returned with status 429 by `POST /v1/chat/messages` when the player already sent
 * `CHAT_POST_MAX` messages within the last `CHAT_POST_WINDOW_SECONDS`, posted or not. See
 * `chatPostRefusedErrorSchema`.
 */
export const CHAT_TOO_FAST_ERROR_CODE = 'chat_too_fast' satisfies ApiErrorCode

/**
 * Error code returned with status 429 by `GET /v1/stream` when the player already has
 * `STREAM_MAX_PER_PLAYER` open streams, or the API process `STREAM_MAX_TOTAL`. See
 * `streamRefusedErrorSchema`.
 */
export const STREAM_LIMIT_REACHED_ERROR_CODE = 'stream_limit_reached' satisfies ApiErrorCode

/**
 * Error code returned with status 403 when a state-changing request (`POST`, `PUT`, `PATCH`,
 * `DELETE`) carries an `Origin` header that is not an origin of the web app. The API's origin
 * check sends it before the route runs. See `requestErrorResponses`.
 */
export const ORIGIN_NOT_ALLOWED_ERROR_CODE = 'origin_not_allowed' satisfies ApiErrorCode

/**
 * Error code returned with status 422 when a command reuses an idempotency key that the player
 * already sent with a different request. See `idempotencyKeyReusedErrorSchema`.
 */
export const IDEMPOTENCY_KEY_REUSED_ERROR_CODE = 'idempotency_key_reused' satisfies ApiErrorCode

/**
 * Error envelope narrowed to a fixed list of codes, for errors that carry no `details`.
 *
 * @param codes Every code the route can return with one status, each one of `API_ERROR_CODES`.
 * @returns Strict object schema `{ error: <one of codes> }`.
 */
export function apiErrorSchema<const Codes extends readonly [ApiErrorCode, ...ApiErrorCode[]]>(
  codes: Codes,
) {
  return z.strictObject({
    error: z.enum(codes),
  })
}

/**
 * Error envelope of one code whose `details` have a shape of their own, for the codes of
 * `DETAILED_ERROR_CODES` other than `invalid_payload`. The detail schema must accept only objects
 * that are also an `ApiErrorDetail` (a `message`, and a `path` when there is one), so that the body
 * is still an `ApiErrorResponse`.
 *
 * @param code The code.
 * @param detail Schema of one entry of `details`.
 * @returns Strict object schema `{ error: code, details: [detail, ...] }`. The API always sends at
 *   least one entry; like `invalidPayloadErrorSchema`, the schema does not require one.
 */
export function apiErrorWithDetailsSchema<
  const Code extends DetailedErrorCode,
  Detail extends z.ZodType<ApiErrorDetail>,
>(code: Code, detail: Detail) {
  return z.strictObject({
    error: z.literal(code),
    details: z.array(detail),
  })
}

/** `400 invalid_payload`: the input failed validation, and `details` lists every issue found. */
export const invalidPayloadErrorSchema = z.strictObject({
  error: z.literal(INVALID_PAYLOAD_ERROR_CODE),
  details: z.array(apiErrorDetailSchema),
})

/** `401 unauthorized`: the request has no valid session cookie. */
export const unauthorizedErrorSchema = apiErrorSchema([UNAUTHORIZED_ERROR_CODE])

/**
 * `429 rate_limited`: the client used up the request budget that the route draws on (its
 * `rateLimit`, `RATE_LIMIT_BUDGETS`). The `retry-after` header gives the seconds until the budget
 * resets. The API rate-limits exactly the routes whose contract declares this response, and each
 * of them names its budget.
 */
export const rateLimitedErrorSchema = apiErrorSchema([RATE_LIMITED_ERROR_CODE])

/**
 * `422 idempotency_key_reused`: the `Idempotency-Key` of the request was already used by the same
 * player for another request (another route, other path parameters or another body). The API
 * declares this response on exactly the routes whose contract is `idempotent` (see
 * `RouteContract`).
 */
export const idempotencyKeyReusedErrorSchema = apiErrorSchema([IDEMPOTENCY_KEY_REUSED_ERROR_CODE])

/**
 * Error responses that any request can get, outside its route contract, because they are raised
 * before a route handler runs or by a failure no route declares:
 *
 * - `400 invalid_payload` when Fastify cannot read the body (malformed JSON, an empty body sent
 *   with `content-type: application/json`, a body that does not match its `content-length`) or
 *   the URL (an invalid percent-encoding). `details` holds one entry whose `code` is the Fastify
 *   error code, such as `FST_ERR_CTP_INVALID_JSON_BODY`.
 * - `403 origin_not_allowed` when a `POST`, `PUT`, `PATCH` or `DELETE` request carries an `Origin`
 *   header that is not an origin the API serves (in production, only `WEB_APP_URL`). A request
 *   without the header is not refused for it: browsers send it with every such request, so a
 *   request without it does not come from a page in a browser, which is what the check guards.
 * - `404 not_found` when no route matches the method and path.
 * - `400 invalid_payload` too when the HTTP server cannot parse the request at all (malformed
 *   HTTP); the `code` of its one detail is the parser's, such as `HPE_INVALID_METHOD`.
 * - `408 request_timeout` when the client does not send the request in time, and
 *   `431 request_header_too_large` when its headers exceed the HTTP server's limit. The
 *   connection is closed after these and after malformed HTTP.
 * - `413 payload_too_large` and `415 unsupported_media_type` when the body is too large or its
 *   content type has no parser.
 * - `500 internal_error` for any unexpected failure. The body never carries the error message.
 */
export const requestErrorResponses = {
  400: invalidPayloadErrorSchema,
  403: apiErrorSchema([ORIGIN_NOT_ALLOWED_ERROR_CODE]),
  404: apiErrorSchema(['not_found']),
  408: apiErrorSchema(['request_timeout']),
  413: apiErrorSchema(['payload_too_large']),
  415: apiErrorSchema(['unsupported_media_type']),
  431: apiErrorSchema(['request_header_too_large']),
  500: apiErrorSchema(['internal_error']),
} as const satisfies Partial<Record<ApiErrorStatus, z.ZodType>>
