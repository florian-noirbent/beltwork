import {
  createRemoteJWKSet,
  decodeJwt,
  importPKCS8,
  jwtVerify,
  SignJWT,
  type JWTVerifyGetKey,
} from 'jose'
import type { Env } from '../env-schema.js'
import type { AppleIdentityClaims, AppleSignIn } from '../types/api.js'

const APPLE_ISSUER = 'https://appleid.apple.com'

const REQUEST_TIMEOUT_MS = 5000

/** Apple's keys are read once, and again when a token names an unknown one. */
const APPLE_KEYS = createRemoteJWKSet(new URL('/auth/keys', APPLE_ISSUER))

type AppleSignInEnv = Pick<
  Env,
  | 'APPLE_SIGN_IN_CLIENT_ID'
  | 'APPLE_SIGN_IN_TEAM_ID'
  | 'APPLE_SIGN_IN_KEY_ID'
  | 'APPLE_SIGN_IN_PRIVATE_KEY'
>

/** The environment has all the settings or none. */
export function createAppleSignIn(
  env: AppleSignInEnv,
  { keys = APPLE_KEYS, fetch = globalThis.fetch }: { keys?: JWTVerifyGetKey; fetch?: Fetch } = {},
): AppleSignIn | null {
  const {
    APPLE_SIGN_IN_CLIENT_ID: clientId,
    APPLE_SIGN_IN_TEAM_ID: teamId,
    APPLE_SIGN_IN_KEY_ID: keyId,
    APPLE_SIGN_IN_PRIVATE_KEY: privateKey,
  } = env
  if (
    clientId === undefined ||
    teamId === undefined ||
    keyId === undefined ||
    privateKey === undefined
  ) {
    return null
  }

  const createClientSecret = async () =>
    new SignJWT()
      .setProtectedHeader({ alg: 'ES256', kid: keyId })
      .setIssuer(teamId)
      .setSubject(clientId)
      .setAudience(APPLE_ISSUER)
      .setIssuedAt()
      .setExpirationTime('5m')
      .sign(await importPKCS8(privateKey, 'ES256'))

  /** `path` is `token` or `revoke`. */
  const post = async (path: string, fields: Record<string, string>): Promise<Response> => {
    const response = await fetch(`${APPLE_ISSUER}/auth/${path}`, {
      method: 'POST',
      body: new URLSearchParams({
        client_id: clientId,
        client_secret: await createClientSecret(),
        ...fields,
      }),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    })
    if (!response.ok) {
      throw new Error(`Apple answered ${String(response.status)} to auth/${path}`)
    }
    return response
  }

  return {
    async verifyIdentityToken(identityToken) {
      const { payload } = await jwtVerify(identityToken, keys, {
        issuer: APPLE_ISSUER,
        audience: clientId,
        requiredClaims: ['sub', 'exp'],
      })
      return toClaims(payload)
    },

    async exchangeCode(authorizationCode, subs) {
      const response = await post('token', {
        grant_type: 'authorization_code',
        code: authorizationCode,
      })
      const tokens = (await response.json()) as { id_token?: unknown; refresh_token?: unknown }
      if (typeof tokens.id_token !== 'string' || typeof tokens.refresh_token !== 'string') {
        throw new Error('Apple answered without tokens')
      }
      // It comes from Apple itself, so its signature proves nothing more.
      const { sub } = decodeJwt(tokens.id_token)
      if (sub === undefined || !subs.includes(sub)) {
        throw new Error('the code is of another Apple account')
      }
      return tokens.refresh_token
    },

    async revokeAccess(refreshToken) {
      await post('revoke', { token: refreshToken, token_type_hint: 'refresh_token' })
    },
  }
}

type Fetch = typeof globalThis.fetch

/** Apple sends `email_verified` as a boolean or as text. */
function toClaims(payload: Record<string, unknown>): AppleIdentityClaims {
  const { sub, email, email_verified: isVerified } = payload
  if (typeof sub !== 'string' || sub === '') {
    throw new Error('the token names no account')
  }
  const isProven = isVerified === true || isVerified === 'true'
  return {
    sub,
    email:
      isProven && typeof email === 'string' && email !== '' ? email.trim().toLowerCase() : null,
  }
}
