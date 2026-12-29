import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from 'jose'
import { describe, expect, it } from 'vitest'
import { createDefaultVerifyGoogleIdToken, googleTokenErrorCode } from './google.js'

describe('googleTokenErrorCode', () => {
  it('reports an unverified Google email as google_email_not_verified', () => {
    expect(googleTokenErrorCode(new Error('google_email_not_verified'))).toBe(
      'google_email_not_verified',
    )
  })

  it('reports any other verification error as invalid_google_token', () => {
    expect(googleTokenErrorCode(new Error('invalid_google_sub'))).toBe('invalid_google_token')
    expect(googleTokenErrorCode(new Error('"exp" claim timestamp check failed'))).toBe(
      'invalid_google_token',
    )
  })

  it('reports non-Error values as invalid_google_token', () => {
    expect(googleTokenErrorCode('google_email_not_verified')).toBe('invalid_google_token')
    expect(googleTokenErrorCode(undefined)).toBe('invalid_google_token')
  })
})

describe('createDefaultVerifyGoogleIdToken', () => {
  async function verify(clientIds: string, audience: string) {
    const { publicKey, privateKey } = await generateKeyPair('RS256')
    const keys = createLocalJWKSet({ keys: [{ ...(await exportJWK(publicKey)), kid: 'g' }] })
    const token = await new SignJWT({ sub: '1', email: 'Ada@Example.com', email_verified: true })
      .setProtectedHeader({ alg: 'RS256', kid: 'g' })
      .setIssuer('https://accounts.google.com')
      .setAudience(audience)
      .setExpirationTime('5m')
      .sign(privateKey)
    const env = {
      GOOGLE_CLIENT_ID: clientIds,
      GOOGLE_ALLOWED_ISSUERS: 'https://accounts.google.com',
    }
    return createDefaultVerifyGoogleIdToken(env, keys)(token)
  }

  it.each(['web', 'phone'])('accepts a token for one of its client ids: %s', async (audience) => {
    expect(await verify('web, phone', audience)).toEqual({
      sub: '1',
      email: 'ada@example.com',
      emailVerified: true,
    })
  })

  it('refuses a token for another client, and every token without a client id', async () => {
    await expect(verify('web, phone', 'other')).rejects.toThrow('aud')
    await expect(verify('', 'web')).rejects.toThrow('google_client_id_not_configured')
    await expect(verify(' , ', '')).rejects.toThrow('google_client_id_not_configured')
  })
})
