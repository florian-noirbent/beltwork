import {
  apiRoutes,
  type AccountSettingsRequest,
  type AuthenticatedSessionResponse,
  type DeleteAccountRequest,
  type SessionBootstrapResponse,
} from '@beltwork/contracts'
import { callRoute } from '../../api/contractClient'
import { ApiRequestError } from '../../api/errors'
import { isNativeApp } from '../../native/nativeApp'

/**
 * How long a phone app waits for the first answer of the game server. A server that is off often
 * does not refuse the connection, and the app would else stay on its loading screen.
 */
export const BOOTSTRAP_TIMEOUT_MS = 15_000

export class BootstrapTimeoutError extends Error {
  override readonly name = 'BootstrapTimeoutError'
}

/**
 * The call is given up, not only its wait: a late answer would else write its session token over a
 * newer one.
 */
async function bootstrapWithinTimeout(): Promise<SessionBootstrapResponse> {
  const controller = new AbortController()
  const timer = setTimeout(() => {
    controller.abort(new BootstrapTimeoutError('the game server did not answer in time'))
  }, BOOTSTRAP_TIMEOUT_MS)
  try {
    return await callRoute(apiRoutes.auth.sessionBootstrap, { signal: controller.signal })
  } finally {
    clearTimeout(timer)
  }
}

export async function bootstrapSession(): Promise<SessionBootstrapResponse> {
  try {
    return isNativeApp()
      ? await bootstrapWithinTimeout()
      : await callRoute(apiRoutes.auth.sessionBootstrap)
  } catch (error) {
    // An app often starts without a network, or while the server restarts. It then waits for an answer
    // instead of offering a new station to a guest, whose own would be lost.
    if (error instanceof ApiRequestError && !isNativeApp()) {
      return { authenticated: false }
    }

    throw error
  }
}

export async function startNowAsGuest(): Promise<AuthenticatedSessionResponse> {
  return callRoute(apiRoutes.auth.startNow)
}

export async function signInWithEmailPassword(
  email: string,
  password: string,
): Promise<AuthenticatedSessionResponse> {
  return callRoute(apiRoutes.auth.login, { body: { email, password } })
}

export async function saveAccountSettings(
  payload: AccountSettingsRequest,
): Promise<AuthenticatedSessionResponse> {
  return callRoute(apiRoutes.auth.accountSettings, { body: payload })
}

export async function requestPasswordReset(email: string): Promise<void> {
  await callRoute(apiRoutes.auth.requestPasswordReset, { body: { email } })
}

export async function resetPassword(
  token: string,
  password: string,
): Promise<AuthenticatedSessionResponse> {
  return callRoute(apiRoutes.auth.resetPassword, { body: { token, password } })
}

export async function deleteAccount(proof: DeleteAccountRequest): Promise<void> {
  await callRoute(apiRoutes.auth.deleteAccount, { body: proof })
}

/** Signing out locally does not depend on the answer, so an error status is ignored. */
export async function logoutSession(): Promise<void> {
  try {
    await callRoute(apiRoutes.auth.logout)
  } catch (error) {
    if (!(error instanceof ApiRequestError)) {
      throw error
    }
  }
}

export async function signInWithGoogle(idToken: string): Promise<AuthenticatedSessionResponse> {
  return callRoute(apiRoutes.auth.googleSignIn, { body: { id_token: idToken } })
}

export async function linkGoogleAccount(idToken: string): Promise<AuthenticatedSessionResponse> {
  return callRoute(apiRoutes.auth.googleLink, { body: { id_token: idToken } })
}

export async function signInWithApple(idToken: string): Promise<AuthenticatedSessionResponse> {
  return callRoute(apiRoutes.auth.appleSignIn, { body: { id_token: idToken } })
}

export async function linkAppleAccount(idToken: string): Promise<AuthenticatedSessionResponse> {
  return callRoute(apiRoutes.auth.appleLink, { body: { id_token: idToken } })
}
