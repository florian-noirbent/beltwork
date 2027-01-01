import { z } from 'zod'
import { entityIdSchema } from './common.js'
import {
  apiErrorSchema,
  invalidPayloadErrorSchema,
  rateLimitedErrorSchema,
  type ApiErrorCode,
  UNAUTHORIZED_ERROR_CODE,
} from './errors.js'
import type { RouteContract } from './route.js'

const authTypeSchema = z.enum(['guest', 'local', 'google', 'apple'])

export type AuthType = z.infer<typeof authTypeSchema>

/**
 * How many commander portraits a player can pick from, numbered from 1. The check constraint
 * `players_portrait_range_chk` repeats it, so a new count needs a migration.
 */
export const COMMANDER_PORTRAIT_COUNT = 16

export const commanderPortraitSchema = z.int().min(1).max(COMMANDER_PORTRAIT_COUNT)

/**
 * The emails are empty strings, not `null`, when absent. `portrait` is the stored one,
 * else, for a player older than the portraits, the one a hash of their id gives.
 */
export const authProfileSchema = z.strictObject({
  id: entityIdSchema,
  display_name: z.string(),
  auth_type: authTypeSchema,
  email: z.string(),
  has_password: z.boolean(),
  google_linked: z.boolean(),
  google_linked_email: z.string(),
  apple_linked: z.boolean(),
  /** Often a relay address of Apple, for a player who hides their own. */
  apple_linked_email: z.string(),
  portrait: commanderPortraitSchema,
})

export type AuthProfile = z.infer<typeof authProfileSchema>

export const authenticatedSessionResponseSchema = z.strictObject({
  authenticated: z.literal(true),
  profile: authProfileSchema,
})

export type AuthenticatedSessionResponse = z.infer<typeof authenticatedSessionResponseSchema>

export const sessionBootstrapResponseSchema = z.discriminatedUnion('authenticated', [
  z.strictObject({ authenticated: z.literal(false) }),
  authenticatedSessionResponseSchema,
])

export type SessionBootstrapResponse = z.infer<typeof sessionBootstrapResponseSchema>

/** Logout always succeeds, with or without a session. */
const logoutResponseSchema = z.strictObject({
  ok: z.literal(true),
})

export const PASSWORD_MIN_LENGTH = 8

/** Keeps the hashed input bounded. */
export const PASSWORD_MAX_LENGTH = 128

/**
 * Length is the only rule. Sign-in does not check it, so a password saved before the rule still
 * works.
 */
const newPasswordSchema = z.string().min(PASSWORD_MIN_LENGTH).max(PASSWORD_MAX_LENGTH)

/** The email is trimmed before it is checked. */
export const loginRequestSchema = z.object({
  email: z.string().trim().email(),
  password: z.string().min(1),
})

/**
 * The page of the website that Apple is told to return to. Sign in with Apple opens in a window of its
 * own, so nothing is sent there, but Apple checks that the address is registered.
 */
export const APPLE_RETURN_PATH = '/login'

/** An ID token of Google or Apple. */
const idTokenRequestSchema = z.object({
  id_token: z.string().min(1),
})

/** `email` and `password` must be sent together. The route checks that after this schema. */
export const accountSettingsRequestSchema = z.object({
  display_name: z.string().trim().min(1).max(100).optional(),
  email: z.string().trim().email().optional(),
  password: newPasswordSchema.optional(),
  /** Required with an email and a password when the player has a password. */
  current_password: z.string().min(1).optional(),
  portrait: commanderPortraitSchema.optional(),
})

export type AccountSettingsRequest = z.infer<typeof accountSettingsRequestSchema>

export const passwordResetRequestSchema = z.object({
  email: z.string().trim().email(),
})

export const passwordResetSchema = z.object({
  /** From the link of the email. */
  token: z.string().min(1).max(200),
  password: newPasswordSchema,
})

export const deleteAccountRequestSchema = z.object({
  /** Required when the player has one. */
  password: z.string().min(1).optional(),
  /**
   * A fresh one of Sign in with Apple, from the iPhone app or the website. With it the game also ends
   * its access to the player's Apple account.
   */
  apple_authorization_code: z.string().min(1).max(1000).optional(),
})

export type DeleteAccountRequest = z.infer<typeof deleteAccountRequestSchema>

/** Sent with status 401. */
const GOOGLE_TOKEN_ERROR_CODES = [
  'invalid_google_token',
  'google_email_not_verified',
] as const satisfies readonly ApiErrorCode[]

export type GoogleTokenErrorCode = (typeof GOOGLE_TOKEN_ERROR_CODES)[number]

/** The session's player no longer exists. */
const playerNotFoundErrorSchema = apiErrorSchema(['player_not_found'])

/** Shared by `POST /v1/auth/login` and its alias `POST /auth/login`. */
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
    body: idTokenRequestSchema,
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
    body: idTokenRequestSchema,
    responses: {
      200: authenticatedSessionResponseSchema,
      400: invalidPayloadErrorSchema,
      401: apiErrorSchema([UNAUTHORIZED_ERROR_CODE, ...GOOGLE_TOKEN_ERROR_CODES]),
      404: playerNotFoundErrorSchema,
      409: apiErrorSchema(['google_identity_in_use', 'email_already_used']),
      429: rateLimitedErrorSchema,
    },
  },
  appleSignIn: {
    method: 'POST',
    path: '/v1/auth/apple',
    summary: 'Sign in with an Apple identity token, creating the player and station on first use.',
    rateLimit: 'auth',
    body: idTokenRequestSchema,
    responses: {
      200: authenticatedSessionResponseSchema,
      400: invalidPayloadErrorSchema,
      401: apiErrorSchema(['invalid_apple_token']),
      404: playerNotFoundErrorSchema,
      429: rateLimitedErrorSchema,
    },
  },
  appleLink: {
    method: 'POST',
    path: '/v1/settings/account/apple-link',
    summary: 'Link an Apple identity to the current player.',
    rateLimit: 'auth',
    body: idTokenRequestSchema,
    responses: {
      200: authenticatedSessionResponseSchema,
      400: invalidPayloadErrorSchema,
      401: apiErrorSchema([UNAUTHORIZED_ERROR_CODE, 'invalid_apple_token']),
      404: playerNotFoundErrorSchema,
      409: apiErrorSchema(['apple_identity_in_use', 'email_already_used']),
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
      401: apiErrorSchema([UNAUTHORIZED_ERROR_CODE, 'invalid_credentials']),
      404: playerNotFoundErrorSchema,
      409: apiErrorSchema(['email_already_used']),
      429: rateLimitedErrorSchema,
    },
  },
  requestPasswordReset: {
    method: 'POST',
    path: '/v1/auth/password-reset/request',
    summary:
      'Email a link to set a new password. The answer never tells whether an account exists.',
    rateLimit: 'email',
    body: passwordResetRequestSchema,
    responses: {
      200: z.strictObject({ ok: z.literal(true) }),
      400: invalidPayloadErrorSchema,
      429: rateLimitedErrorSchema,
      503: apiErrorSchema(['email_unavailable']),
    },
  },
  resetPassword: {
    method: 'POST',
    path: '/v1/auth/password-reset',
    summary: 'Set a new password with the token of the email, end every session and sign in.',
    rateLimit: 'auth',
    body: passwordResetSchema,
    responses: {
      200: authenticatedSessionResponseSchema,
      400: z.union([invalidPayloadErrorSchema, apiErrorSchema(['invalid_reset_token'])]),
      404: playerNotFoundErrorSchema,
      429: rateLimitedErrorSchema,
    },
  },
  deleteAccount: {
    method: 'POST',
    path: '/v1/settings/account/delete',
    summary: 'Delete the player and their station for good, and end their VIP subscription.',
    rateLimit: 'auth',
    body: deleteAccountRequestSchema,
    responses: {
      200: z.strictObject({ ok: z.literal(true) }),
      400: invalidPayloadErrorSchema,
      401: apiErrorSchema([UNAUTHORIZED_ERROR_CODE, 'invalid_credentials', 'invalid_apple_token']),
      429: rateLimitedErrorSchema,
      503: apiErrorSchema(['payments_unavailable']),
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
