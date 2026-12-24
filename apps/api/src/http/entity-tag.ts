import { createHash } from 'node:crypto'

/**
 * Entity tags and the `If-None-Match` check (RFC 9110) for responses whose body is fixed for the
 * life of the process.
 */

/** `"<opaque>"`, or `W/"<opaque>"` for a weak tag. */
const ENTITY_TAG_PATTERN = /(?:W\/)?"[\x21\x23-\x7e\x80-\xff]*"/g

/** The SHA-256 digest of the body, in base64url, between double quotes. */
export function entityTagOf(body: string): string {
  return `"${createHash('sha256').update(body).digest('base64url')}"`
}

/** `If-None-Match` compares weakly: only the opaque parts count. */
function opaqueTag(tag: string): string {
  return tag.startsWith('W/') ? tag.slice(2) : tag
}

/** A header without a well-formed tag never matches, and `*` always does. */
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
