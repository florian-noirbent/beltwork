import { z } from 'zod'

/** Usually a Zod issue. Its other keys, such as `expected`, are kept. */
const apiErrorDetailSchema = z.looseObject({
  message: z.string(),
  code: z.string().optional(),
  path: z.array(z.union([z.string(), z.number()])).optional(),
})

export type ApiErrorDetail = z.infer<typeof apiErrorDetailSchema>

/**
 * Every error code the API sends. The codes after `rate_limited` belong to no route contract: they
 * are sent outside a handler (`requestErrorResponses`).
 */
export const API_ERROR_CODES = [
  'invalid_payload',
  'unauthorized',
  'invalid_credentials',
  'invalid_google_token',
  'google_email_not_verified',
  'invalid_apple_token',
  'player_not_found',
  'google_identity_in_use',
  'apple_identity_in_use',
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
  'needed_by_queue',
  'queue_item_not_found',
  'blueprint_not_found',
  'blueprint_not_runnable_in_building',
  'building_under_construction',
  'building_level_too_low',
  'factory_job_active',
  'invalid_batch_count',
  'factory_job_not_found',
  'asteroid_not_found',
  'asteroid_exhausted',
  'asteroid_has_rig',
  'scanner_required',
  'out_of_range',
  'scan_required',
  'no_available_mining_rig',
  'operation_not_found',
  'operation_not_recallable',
  'storage_full',
  'insufficient_power',
  'thrusters_required',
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
  'chat_suspended',
  'chat_message_not_found',
  'chat_report_not_found',
  'chat_check_unavailable',
  'chat_too_fast',
  'deal_not_available',
  'daily_gift_locked',
  'help_request_not_found',
  'help_already_requested',
  'help_not_ready',
  'help_option_not_offered',
  'own_help_request',
  'account_required',
  'vip_required',
  'vip_already_active',
  'vip_not_active',
  'vip_managed_by_store',
  'purchase_not_recognized',
  'purchase_of_another_player',
  'payments_unavailable',
  'invalid_webhook_signature',
  'invalid_reset_token',
  'email_unavailable',
  'stream_limit_reached',
  'rate_limited',
  'origin_not_allowed',
  'app_outdated',
  'not_found',
  'unsupported_media_type',
  'payload_too_large',
  'request_timeout',
  'request_header_too_large',
  'internal_error',
] as const

export type ApiErrorCode = (typeof API_ERROR_CODES)[number]

export type ApiErrorStatus =
  400 | 401 | 403 | 404 | 408 | 409 | 413 | 415 | 422 | 426 | 429 | 431 | 500 | 503

/**
 * A code always answers with the same status, whatever the route. The API's error handler reads the
 * status from here.
 */
export const API_ERROR_STATUS = {
  invalid_payload: 400,
  unsupported_building_type: 400,
  invalid_slot_index: 400,
  invalid_batch_count: 400,
  invalid_webhook_signature: 400,
  invalid_reset_token: 400,
  unauthorized: 401,
  invalid_credentials: 401,
  invalid_google_token: 401,
  google_email_not_verified: 401,
  invalid_apple_token: 401,
  origin_not_allowed: 403,
  player_not_found: 404,
  station_not_found: 404,
  building_not_found: 404,
  blueprint_not_found: 404,
  factory_job_not_found: 404,
  asteroid_not_found: 404,
  operation_not_found: 404,
  queue_item_not_found: 404,
  wallet_not_found: 404,
  hub_not_found: 404,
  contract_week_not_found: 404,
  contract_not_found: 404,
  chat_message_not_found: 404,
  chat_report_not_found: 404,
  help_request_not_found: 404,
  not_found: 404,
  request_timeout: 408,
  google_identity_in_use: 409,
  apple_identity_in_use: 409,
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
  needed_by_queue: 409,
  blueprint_not_runnable_in_building: 409,
  building_under_construction: 409,
  building_level_too_low: 409,
  factory_job_active: 409,
  no_available_mining_rig: 409,
  asteroid_exhausted: 409,
  asteroid_has_rig: 409,
  scanner_required: 409,
  out_of_range: 409,
  scan_required: 409,
  operation_not_recallable: 409,
  storage_full: 409,
  insufficient_power: 409,
  thrusters_required: 409,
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
  chat_suspended: 409,
  deal_not_available: 409,
  daily_gift_locked: 409,
  help_already_requested: 409,
  help_not_ready: 409,
  help_option_not_offered: 409,
  own_help_request: 409,
  account_required: 409,
  vip_required: 409,
  vip_already_active: 409,
  vip_not_active: 409,
  vip_managed_by_store: 409,
  purchase_not_recognized: 409,
  purchase_of_another_player: 409,
  payload_too_large: 413,
  unsupported_media_type: 415,
  idempotency_key_reused: 422,
  app_outdated: 426,
  chat_too_fast: 429,
  stream_limit_reached: 429,
  rate_limited: 429,
  request_header_too_large: 431,
  internal_error: 500,
  chat_check_unavailable: 503,
  payments_unavailable: 503,
  email_unavailable: 503,
} as const satisfies Record<ApiErrorCode, ApiErrorStatus>

const apiErrorCodeSchema = z.enum(API_ERROR_CODES)

export const apiErrorResponseSchema = z.strictObject({
  error: apiErrorCodeSchema,
  details: z.array(apiErrorDetailSchema).optional(),
})

export type ApiErrorResponse = z.infer<typeof apiErrorResponseSchema>

export const INVALID_PAYLOAD_ERROR_CODE = 'invalid_payload' satisfies ApiErrorCode

/**
 * The codes that carry `details`: the issues of the input, what the API would accept instead, or the
 * end of a chat ban or suspension. Every other code is sent without.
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
  'chat_suspended',
] as const satisfies readonly ApiErrorCode[]

export type DetailedErrorCode = (typeof DETAILED_ERROR_CODES)[number]

export const UNAUTHORIZED_ERROR_CODE = 'unauthorized' satisfies ApiErrorCode

export const RATE_LIMITED_ERROR_CODE = 'rate_limited' satisfies ApiErrorCode

export const CHAT_MESSAGE_REFUSED_ERROR_CODE = 'chat_message_refused' satisfies ApiErrorCode

export const CHAT_BANNED_ERROR_CODE = 'chat_banned' satisfies ApiErrorCode

export const CHAT_SUSPENDED_ERROR_CODE = 'chat_suspended' satisfies ApiErrorCode

export const CHAT_CHECK_UNAVAILABLE_ERROR_CODE = 'chat_check_unavailable' satisfies ApiErrorCode

export const CHAT_TOO_FAST_ERROR_CODE = 'chat_too_fast' satisfies ApiErrorCode

export const STREAM_LIMIT_REACHED_ERROR_CODE = 'stream_limit_reached' satisfies ApiErrorCode

export const ORIGIN_NOT_ALLOWED_ERROR_CODE = 'origin_not_allowed' satisfies ApiErrorCode

export const APP_OUTDATED_ERROR_CODE = 'app_outdated' satisfies ApiErrorCode

const IDEMPOTENCY_KEY_REUSED_ERROR_CODE = 'idempotency_key_reused' satisfies ApiErrorCode

/** For errors that carry no `details`. */
export function apiErrorSchema<const Codes extends readonly [ApiErrorCode, ...ApiErrorCode[]]>(
  codes: Codes,
) {
  return z.strictObject({
    error: z.enum(codes),
  })
}

/**
 * For the codes of `DETAILED_ERROR_CODES` other than `invalid_payload`. The detail must also be a
 * valid `ApiErrorDetail`.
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

/** `details` lists every issue found. */
export const invalidPayloadErrorSchema = z.strictObject({
  error: z.literal(INVALID_PAYLOAD_ERROR_CODE),
  details: z.array(apiErrorDetailSchema),
})

export const unauthorizedErrorSchema = apiErrorSchema([UNAUTHORIZED_ERROR_CODE])

/**
 * `retry-after` gives the seconds until the budget resets. The API rate-limits exactly the routes
 * whose contract declares this response.
 */
export const rateLimitedErrorSchema = apiErrorSchema([RATE_LIMITED_ERROR_CODE])

/**
 * The player already used the key for another request. Declared on exactly the `idempotent` routes.
 */
export const idempotencyKeyReusedErrorSchema = apiErrorSchema([IDEMPOTENCY_KEY_REUSED_ERROR_CODE])

/**
 * Error responses that any request can get outside its route contract, raised before a handler runs
 * or by an unexpected failure.
 *
 * - `400 invalid_payload`: Fastify cannot read the body or the URL, or the request is malformed
 *   HTTP.
 * - `403 origin_not_allowed`: a state-changing request carries an `Origin` that is not the web
 *   app's. A request without the header passes, since browsers always send it.
 * - `408` and `431`: the connection is closed after these.
 * - `426 app_outdated`: a phone app older than the API still serves. It must be updated.
 * - `500 internal_error`: the body never carries the error message.
 */
export const requestErrorResponses = {
  400: invalidPayloadErrorSchema,
  403: apiErrorSchema([ORIGIN_NOT_ALLOWED_ERROR_CODE]),
  404: apiErrorSchema(['not_found']),
  408: apiErrorSchema(['request_timeout']),
  413: apiErrorSchema(['payload_too_large']),
  415: apiErrorSchema(['unsupported_media_type']),
  426: apiErrorSchema([APP_OUTDATED_ERROR_CODE]),
  431: apiErrorSchema(['request_header_too_large']),
  500: apiErrorSchema(['internal_error']),
} as const satisfies Partial<Record<ApiErrorStatus, z.ZodType>>
