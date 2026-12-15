import { describe, expect, it } from 'vitest'
import { entityTagOf, ifNoneMatchMatches } from './entity-tag.js'

describe('entityTagOf', () => {
  it('builds a quoted strong tag from the SHA-256 digest of the body', () => {
    // SHA-256 of the empty string, in base64url.
    expect(entityTagOf('')).toBe('"47DEQpj8HBSa-_TImW-5JCeuQeRkm5NMpJWZG3hSuFU"')
  })

  it('gives different bodies different tags and equal bodies equal tags', () => {
    expect(entityTagOf('{"a":1}')).toBe(entityTagOf('{"a":1}'))
    expect(entityTagOf('{"a":1}')).not.toBe(entityTagOf('{"a":2}'))
  })
})

describe('ifNoneMatchMatches', () => {
  const tag = entityTagOf('body')

  it('does not match without a header', () => {
    expect(ifNoneMatchMatches(undefined, tag)).toBe(false)
  })

  it('matches the current tag, alone or in a list', () => {
    expect(ifNoneMatchMatches(tag, tag)).toBe(true)
    expect(ifNoneMatchMatches(`"old", ${tag}`, tag)).toBe(true)
    expect(ifNoneMatchMatches(`"old",${tag}, "older"`, tag)).toBe(true)
  })

  it('compares weakly: a weak form of the current tag matches', () => {
    expect(ifNoneMatchMatches(`W/${tag}`, tag)).toBe(true)
  })

  it('matches * whatever the tag', () => {
    expect(ifNoneMatchMatches('*', tag)).toBe(true)
    expect(ifNoneMatchMatches(' * ', tag)).toBe(true)
  })

  it('does not match other tags, an unquoted tag or a malformed header', () => {
    expect(ifNoneMatchMatches('"old"', tag)).toBe(false)
    expect(ifNoneMatchMatches(tag.slice(1, -1), tag)).toBe(false)
    expect(ifNoneMatchMatches('', tag)).toBe(false)
    expect(ifNoneMatchMatches('W/', tag)).toBe(false)
  })
})
