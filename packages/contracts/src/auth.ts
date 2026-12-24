import { z } from 'zod'
import { entityIdSchema } from './common.js'
import {
  apiErrorSchema,
  invalidPayloadErrorSchema,
  rateLimitedErrorSchema,
  type ApiErrorCode,
  unauthorizedErrorSchema,
  UNAUTHORIZED_ERROR_CODE,
} from './errors.js'
import type { RouteContract } from './route.js'

/** How the player signs in. A guest has no credentials until they save an email or link Google. */
export const authTypeSchema = z.enum(['guest', 'local', 'google'])

export type AuthType = z.infer<typeof authTypeSchema>

/** How many commander portraits a player can pick from, numbered from 1. */
export const COMMANDER_PORTRAIT_COUNT = 16

/** A commander portrait: its number, from 1 to `COMMANDER_PORTRAIT_COUNT`. */
export const commanderPortraitSchema = z.int().min(1).max(COMMANDER_PORTRAIT_COUNT)

/**
 * The signed-in player. `portrait` is the commander portrait they picked, or the one that a hash
 * of their id gives until they pick one. `email` and `google_linked_email` are empty strings, not `null`, when the
 * player has no email or no linked Google identity.
 */
export const authProfileSchema = z.strictObject({
  id: entityIdSchema,
  display_name: z.string(),
  auth_type: authTypeSchema,
  email: z.string(),
  google_linked: z.boolean(),
  google_linked_email: z.string(),
  portrait: commanderPortraitSchema,
})

export type AuthProfile = z.infer<typeof authProfileSchema>

/** Body of every successful sign-in, registration, link or settings response. */
export const authenticatedSessionResponseSchema = z.strictObject({
  authenticated: z.literal(true),
  profile: authProfileSchema,
})

export type AuthenticatedSessionResponse = z.infer<typeof authenticatedSessionResponseSchema>

/** `GET /v1/session/bootstrap` body: the session state, never an error. */
export const sessionBootstrapResponseSchema = z.discriminatedUnion('authenticated', [
  z.strictObject({ authenticated: z.literal(false) }),
  authenticatedSessionResponseSchema,
])

export type SessionBootstrapResponse = z.infer<typeof sessionBootstrapResponseSchema>

/** `POST /v1/session/logout` body. Logout always succeeds, with or without a session. */
export const logoutResponseSchema = z.strictObject({
  ok: z.literal(true),
})

export type LogoutResponse = z.infer<typeof logoutResponseSchema>

/** Shortest password the API accepts when a player saves one. */
export const PASSWORD_MIN_LENGTH = 8

/**
 * Longest password the API accepts when a player saves one. It leaves room for a passphrase or a
 * password manager's output and keeps the hashed input bounded.
 */
export const PASSWORD_MAX_LENGTH = 128

/**
 * A password a player saves: from `PASSWORD_MIN_LENGTH` to `PASSWORD_MAX_LENGTH` characters, of any
 * kind, kept as typed (not trimmed). There is no rule on character classes: length is what makes
 * a password hard to guess, and the sign-in routes are rate-limited. Sign-in itself checks only
 * that a password is sent (`loginRequestSchema`), so a password saved before these rules still
 * signs in.
 */
export const newPasswordSchema = z.string().min(PASSWORD_MIN_LENGTH).max(PASSWORD_MAX_LENGTH)

/** `POST /v1/auth/login` body. The email is trimmed before it is checked. */
export const loginRequestSchema = z.object({
  email: z.string().trim().email(),
  password: z.string().min(1),
})

export type LoginRequest = z.infer<typeof loginRequestSchema>

/** Body of `POST /v1/auth/google` and `POST /v1/settings/account/google-link`. */
export const googleIdTokenRequestSchema = z.object({
  id_token: z.string().min(1),
})

export type GoogleIdTokenRequest = z.infer<typeof googleIdTokenRequestSchema>

/**
 * `POST /v1/settings/account` body. Every field is optional. `portrait` picks a commander portrait. `password` follows the rules of
 * `newPasswordSchema`. `email` and `password` must be sent together; the route checks that rule after this schema and answers `400 invalid_payload` with
 * one detail, `{ "message": "email and password must be provided together" }`.
 */
export const accountSettingsRequestSchema = z.object({
  display_name: z.string().trim().min(1).max(100).optional(),
  email: z.string().trim().email().optional(),
  password: newPasswordSchema.optional(),
  portrait: commanderPortraitSchema.optional(),
})

export type AccountSettingsRequest = z.infer<typeof accountSettingsRequestSchema>

/** Codes returned with status 401 when the Google ID token is rejected. */
export const GOOGLE_TOKEN_ERROR_CODES = [
  'invalid_google_token',
  'google_email_not_verified',
] as const satisfies readonly ApiErrorCode[]

export type GoogleTokenErrorCode = (typeof GOOGLE_TOKEN_ERROR_CODES)[number]

/** `404 player_not_found`: the session's player no longer exists. */
export const playerNotFoundErrorSchema = apiErrorSchema(['player_not_found'])

/** Input and responses shared by `POST /v1/auth/login` and its alias `POST /auth/login`. */
const loginExchange = {
  rateLimit: 'auth',
  body: loginRequestSchema,
  responses: {
    200: authenticatedSessionResponseSchema,
    400: invalidPayloadErrorSchema,
    401: apiErrorSchema(['invalid_credentials']),
    404: playerNotFoundErrorSchema,
    429: rateLimitedErrorSchema,
  },
} as const

export const authRoutes = {
  sessionBootstrap: {
    method: 'GET',
    path: '/v1/session/bootstrap',
    summary: 'Resolve the auth state from the session cookie.',
    responses: {
      200: sessionBootstrapResponseSchema,
    },
  },
  startNow: {
    method: 'POST',
    path: '/v1/session/start-now',
    summary: 'Create a guest player, their station and a session.',
    rateLimit: 'auth',
    responses: {
      200: authenticatedSessionResponseSchema,
      404: playerNotFoundErrorSchema,
      429: rateLimitedErrorSchema,
    },
  },
  login: {
    method: 'POST',
    path: '/v1/auth/login',
    summary: 'Sign in with email and password.',
    ...loginExchange,
  },
  loginAlias: {
    method: 'POST',
    path: '/auth/login',
    summary: 'Alias of `POST /v1/auth/login`.',
    ...loginExchange,
  },
  googleSignIn: {
    method: 'POST',
    path: '/v1/auth/google',
    summary: 'Sign in with a Google ID token, creating the player and station on first use.',
    rateLimit: 'auth',
    body: googleIdTokenRequestSchema,
    responses: {
      200: authenticatedSessionResponseSchema,
      400: invalidPayloadErrorSchema,
      401: apiErrorSchema(GOOGLE_TOKEN_ERROR_CODES),
      404: playerNotFoundErrorSchema,
      429: rateLimitedErrorSchema,
    },
  },
  googleLink: {
    method: 'POST',
    path: '/v1/settings/account/google-link',
    summary: 'Link a Google identity to the current player.',
    rateLimit: 'auth',
    body: googleIdTokenRequestSchema,
    responses: {
      200: authenticatedSessionResponseSchema,
      400: invalidPayloadErrorSchema,
      401: apiErrorSchema([UNAUTHORIZED_ERROR_CODE, ...GOOGLE_TOKEN_ERROR_CODES]),
      404: playerNotFoundErrorSchema,
      409: apiErrorSchema(['google_identity_in_use', 'email_already_used']),
      429: rateLimitedErrorSchema,
    },
  },
  accountSettings: {
    method: 'POST',
    path: '/v1/settings/account',
    summary: 'Rename the player, or save email and password (upgrades a guest to local).',
    rateLimit: 'auth',
    body: accountSettingsRequestSchema,
    responses: {
      200: authenticatedSessionResponseSchema,
      400: invalidPayloadErrorSchema,
      401: unauthorizedErrorSchema,
      404: playerNotFoundErrorSchema,
      409: apiErrorSchema(['email_already_used']),
      429: rateLimitedErrorSchema,
    },
  },
  logout: {
    method: 'POST',
    path: '/v1/session/logout',
    summary: 'Revoke the session, if any, and clear the cookie.',
    rateLimit: 'write',
    responses: {
      200: logoutResponseSchema,
      429: rateLimitedErrorSchema,
    },
  },
} as const satisfies Record<string, RouteContract>
