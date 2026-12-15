import { createHash } from 'node:crypto'

/**
 * Entity tags (RFC 9110 section 8.8.3) for responses whose body is fixed for the life of the
 * process, such as `GET /v1/catalog`, and the `If-None-Match` check of a conditional `GET`
 * (RFC 9110 section 13.1.2).
 */

/** An entity tag as written in a header: `"<opaque>"`, or `W/"<opaque>"` for a weak tag. */
const ENTITY_TAG_PATTERN = /(?:W\/)?"[\x21\x23-\x7e\x80-\xff]*"/g

/**
 * Builds the strong entity tag of a body: the SHA-256 digest of its bytes, in base64url, between
 * double quotes. Two bodies get the same tag only when their bytes are the same.
 *
 * @param body The exact body the response sends.
 * @returns The tag, ready for the `ETag` header, such as `"q1w2..."`.
 */
export function entityTagOf(body: string): string {
  return `"${createHash('sha256').update(body).digest('base64url')}"`
}

/**
 * Removes the weak indicator of an entity tag, for the weak comparison that `If-None-Match` uses:
 * two tags match when their opaque parts are equal, whether either one is weak.
 */
function opaqueTag(tag: string): string {
  return tag.startsWith('W/') ? tag.slice(2) : tag
}

/**
 * Tells whether an `If-None-Match` header matches the current entity tag, in which case a `GET`
 * answers `304 Not Modified` instead of the body.
 *
 * - No header, or one that holds no well-formed entity tag: no match.
 * - `*`: matches, since the resource has a current representation.
 * - A list of tags: matches when any of them equals the current tag by weak comparison.
 *
 * @param header Value of the `If-None-Match` request header, if any. Several header lines are
 *   joined by Node with `, `, which is the same list.
 * @param currentTag Entity tag of the body the request would get, as built by {@link entityTagOf}.
 * @returns `true` when the client already holds the current body.
 */
export function ifNoneMatchMatches(header: string | undefined, currentTag: string): boolean {
  if (header === undefined) {
    return false
  }

  if (header.trim() === '*') {
    return true
  }

  const current = opaqueTag(currentTag)
  return (header.match(ENTITY_TAG_PATTERN) ?? []).some((tag) => opaqueTag(tag) === current)
}
