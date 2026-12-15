import {
  apiRoutes,
  type AccountSettingsRequest,
  type AuthenticatedSessionResponse,
  type SessionBootstrapResponse,
} from '@beltwork/contracts'
import { callRoute } from '../../api/contractClient'
import { ApiRequestError } from '../../api/errors'

/**
 * Auth calls of the web app. Each one sends the request of its route contract and returns the
 * parsed body (see `api/contractClient.ts` for the errors they throw).
 */

/**
 * Resolves the auth state from the session cookie.
 *
 * @returns The session state. An error status counts as signed out, as it always has; a body that
 *   breaks the contract still throws `ApiContractError`.
 */
export async function bootstrapSession(): Promise<SessionBootstrapResponse> {
  try {
    return await callRoute(apiRoutes.auth.sessionBootstrap)
  } catch (error) {
    if (error instanceof ApiRequestError) {
      return { authenticated: false }
    }

    throw error
  }
}

/** Creates a guest player, their station and a session. */
export async function startNowAsGuest(): Promise<AuthenticatedSessionResponse> {
  return callRoute(apiRoutes.auth.startNow)
}

/**
 * Signs in with email and password.
 *
 * @param email The account email.
 * @param password The account password.
 */
export async function signInWithEmailPassword(
  email: string,
  password: string,
): Promise<AuthenticatedSessionResponse> {
  return callRoute(apiRoutes.auth.login, { body: { email, password } })
}

/**
 * Renames the player, or saves email and password together.
 *
 * @param payload The settings to save.
 */
export async function saveAccountSettings(
  payload: AccountSettingsRequest,
): Promise<AuthenticatedSessionResponse> {
  return callRoute(apiRoutes.auth.accountSettings, { body: payload })
}

/**
 * Revokes the session. Signing out locally does not depend on the answer, so an error status is
 * ignored; a body that breaks the contract still throws `ApiContractError`.
 */
export async function logoutSession(): Promise<void> {
  try {
    await callRoute(apiRoutes.auth.logout)
  } catch (error) {
    if (!(error instanceof ApiRequestError)) {
      throw error
    }
  }
}

/**
 * Signs in with a Google ID token.
 *
 * @param idToken The ID token from Google Identity Services.
 */
export async function signInWithGoogle(idToken: string): Promise<AuthenticatedSessionResponse> {
  return callRoute(apiRoutes.auth.googleSignIn, { body: { id_token: idToken } })
}

/**
 * Links a Google identity to the current player.
 *
 * @param idToken The ID token from Google Identity Services.
 * @throws ApiRequestError With code `google_identity_in_use` when another player has it.
 */
export async function linkGoogleAccount(idToken: string): Promise<AuthenticatedSessionResponse> {
  return callRoute(apiRoutes.auth.googleLink, { body: { id_token: idToken } })
}
