/**
 * Extracts the `name=value` pair of the session cookie from a `set-cookie` response header, so a
 * test can send it back in a `cookie` request header.
 *
 * @param setCookieHeader `set-cookie` header of an `app.inject` response.
 * @returns The first cookie's `name=value` pair.
 */
export function getSessionCookiePair(setCookieHeader: string | string[] | undefined): string {
  const rawCookie = Array.isArray(setCookieHeader) ? setCookieHeader[0] : setCookieHeader
  if (!rawCookie) {
    throw new Error('missing set-cookie header')
  }

  const [cookiePair] = rawCookie.split(';')
  if (!cookiePair) {
    throw new Error('invalid set-cookie header')
  }

  return cookiePair
}
