import { createHash, timingSafeEqual } from 'node:crypto'

const BEARER_PREFIX = 'Bearer '

function digest(value: string): Buffer {
  return createHash('sha256').update(value).digest()
}

/**
 * Without a configured token every scrape may. The comparison takes the same time whatever the sent
 * value.
 */
export function isAuthorizedScrape(
  authorization: string | undefined,
  token: string | undefined,
): boolean {
  if (token === undefined) {
    return true
  }
  if (authorization === undefined || !authorization.startsWith(BEARER_PREFIX)) {
    return false
  }
  // Both digests have the same length, which `timingSafeEqual` requires.
  return timingSafeEqual(digest(authorization.slice(BEARER_PREFIX.length)), digest(token))
}
