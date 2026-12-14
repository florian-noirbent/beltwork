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
 * Every error code a route sends in the envelope, across all routes. Route contracts pick the
 * codes of each status from this list (`apiErrorSchema`), so a new code is added here first.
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
  'asteroid_not_found',
  'no_available_mining_rig',
  'operation_not_found',
  'operation_not_recallable',
] as const

/** A machine-readable error code of the API, from `API_ERROR_CODES`. */
export type ApiErrorCode = (typeof API_ERROR_CODES)[number]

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

/** Error code returned with status 401 when a route that needs a session gets none. */
export const UNAUTHORIZED_ERROR_CODE = 'unauthorized' satisfies ApiErrorCode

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

/** `400 invalid_payload`: the input failed validation, and `details` lists every issue found. */
export const invalidPayloadErrorSchema = z.strictObject({
  error: z.literal(INVALID_PAYLOAD_ERROR_CODE),
  details: z.array(apiErrorDetailSchema),
})

/** `401 unauthorized`: the request has no valid session cookie. */
export const unauthorizedErrorSchema = apiErrorSchema([UNAUTHORIZED_ERROR_CODE])
