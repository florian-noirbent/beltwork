import type { GoogleTokenErrorCode } from '@beltwork/contracts'
import { createRemoteJWKSet, jwtVerify, type JWTPayload, type JWTVerifyGetKey } from 'jose'
import type { env } from '../config.js'
import type { GoogleIdentityClaims, VerifyGoogleIdToken } from '../types/api.js'

const GOOGLE_JWKS = createRemoteJWKSet(new URL('https://www.googleapis.com/oauth2/v3/certs'))

function normalizeEmail(value: string): string {
  return value.trim().toLowerCase()
}

function splitSetting(value: string): string[] {
  return value
    .split(',')
    .map((part) => part.trim())
    .filter((part) => part.length > 0)
}

function parseEmailVerifiedClaim(payload: JWTPayload): boolean {
  if (payload.email_verified === true) {
    return true
  }

  if (payload.email_verified === 'true') {
    return true
  }

  return false
}

export function googleTokenErrorCode(error: unknown): GoogleTokenErrorCode {
  return error instanceof Error && error.message === 'google_email_not_verified'
    ? 'google_email_not_verified'
    : 'invalid_google_token'
}

export function createDefaultVerifyGoogleIdToken(
  googleEnv: Pick<typeof env, 'GOOGLE_ALLOWED_ISSUERS' | 'GOOGLE_CLIENT_ID'>,
  keys: JWTVerifyGetKey = GOOGLE_JWKS,
): VerifyGoogleIdToken {
  return async function defaultVerifyGoogleIdToken(idToken: string): Promise<GoogleIdentityClaims> {
    const clientIds = splitSetting(googleEnv.GOOGLE_CLIENT_ID)
    if (clientIds.length === 0) {
      throw new Error('google_client_id_not_configured')
    }

    const { payload } = await jwtVerify(idToken, keys, {
      audience: clientIds,
      issuer: splitSetting(googleEnv.GOOGLE_ALLOWED_ISSUERS),
    })

    if (typeof payload.sub !== 'string' || payload.sub.length === 0) {
      throw new Error('invalid_google_sub')
    }

    if (typeof payload.email !== 'string' || payload.email.length === 0) {
      throw new Error('invalid_google_email')
    }

    const emailVerified = parseEmailVerifiedClaim(payload)
    if (!emailVerified) {
      throw new Error('google_email_not_verified')
    }

    return {
      sub: payload.sub,
      email: normalizeEmail(payload.email),
      emailVerified,
    }
  }
}
