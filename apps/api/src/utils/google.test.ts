import { describe, expect, it } from 'vitest'
import { googleTokenErrorCode } from './google.js'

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
