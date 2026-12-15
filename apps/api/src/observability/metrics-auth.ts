import { createHash, timingSafeEqual } from 'node:crypto'

const BEARER_PREFIX = 'Bearer '

function digest(value: string): Buffer {
  return createHash('sha256').update(value).digest()
}

/**
 * Decides whether a scrape of a metrics endpoint may read the metrics. With no token configured
 * (`METRICS_TOKEN` unset, which only development and test allow) every scrape may. Otherwise the
 * request must send `Authorization: Bearer <token>`. The comparison takes the same time whatever
 * the sent value, so it does not reveal the token a character at a time.
 *
 * @param authorization The `Authorization` header of the request, if any.
 * @param token The configured `METRICS_TOKEN`, if any.
 * @returns `true` when the scrape is allowed.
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
