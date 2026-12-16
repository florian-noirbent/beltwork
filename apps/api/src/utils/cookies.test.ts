import { describe, expect, it } from 'vitest'
import {
  decodeAndVerifySignedSessionCookieValue,
  encodeSignedSessionCookieValue,
  parseCookies,
  serializeExpiredSessionCookie,
  serializeSessionCookie,
} from './cookies.js'

/** Cookie settings of a mode, with a secret long enough for production. */
function cookieEnv(mode: 'development' | 'test' | 'production') {
  return {
    NODE_ENV: mode,
    SESSION_COOKIE_NAME: 'beltwork_session',
    SESSION_COOKIE_SECRET: 's'.repeat(32),
  }
}

/** The attributes of a serialized cookie, without its `name=value` pair. */
function attributesOf(cookie: string): string[] {
  return cookie.split('; ').slice(1)
}

describe('cookies utils', () => {
  it('parses cookie header pairs', () => {
    const parsed = parseCookies('foo=bar; answer=42')
    expect(parsed).toEqual({ foo: 'bar', answer: '42' })
  })

  it('skips a pair whose percent-encoding is invalid and keeps the others', () => {
    expect(parseCookies('broken=%E0%A4%A; %ZZ=1; beltwork_session=abc%2Edef')).toEqual({
      beltwork_session: 'abc.def',
    })
  })

  it('verifies signed session token and rejects tampered values', () => {
    const secret = 'secret-123'
    const signed = encodeSignedSessionCookieValue('token-abc', secret)

    expect(decodeAndVerifySignedSessionCookieValue(signed, secret)).toBe('token-abc')
    expect(decodeAndVerifySignedSessionCookieValue(`${signed}tampered`, secret)).toBeNull()
  })

  it('sets and clears the session cookie as HttpOnly and SameSite=Lax, and Secure in production only', () => {
    for (const serialize of [
      (mode: Parameters<typeof cookieEnv>[0]) => serializeSessionCookie('token', cookieEnv(mode)),
      (mode: Parameters<typeof cookieEnv>[0]) => serializeExpiredSessionCookie(cookieEnv(mode)),
    ]) {
      const production = attributesOf(serialize('production'))
      expect(production).toEqual(expect.arrayContaining(['HttpOnly', 'SameSite=Lax', 'Secure']))

      for (const mode of ['development', 'test'] as const) {
        const local = attributesOf(serialize(mode))
        expect(local).toEqual(expect.arrayContaining(['HttpOnly', 'SameSite=Lax']))
        expect(local).not.toContain('Secure')
      }
    }
  })
})
