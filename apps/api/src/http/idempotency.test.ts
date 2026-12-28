import { apiRoutes, IDEMPOTENCY_KEY_MAX_LENGTH } from '@beltwork/contracts'
import { describe, expect, it } from 'vitest'
import {
  canonicalJson,
  idempotentRequest,
  idempotentRequestHash,
  readIdempotencyKey,
} from './idempotency.js'

const launch = apiRoutes.mining.startOperation
const recall = apiRoutes.mining.recallOperation
const asteroidA = '7b0f1f8e-3c55-4a8e-9a43-1f1f1f1f1f1f'
const asteroidB = '7b0f1f8e-3c55-4a8e-9a43-2f2f2f2f2f2f'

describe('canonicalJson', () => {
  it('writes the keys of every object sorted, at every depth', () => {
    expect(canonicalJson({ b: 1, a: { d: [{ f: 1, e: 2 }], c: null } })).toBe(
      '{"a":{"c":null,"d":[{"e":2,"f":1}]},"b":1}',
    )
  })

  it('gives the same text for objects whose keys were written in another order', () => {
    expect(canonicalJson({ x: 1, y: 2 })).toBe(canonicalJson({ y: 2, x: 1 }))
  })

  it('leaves out undefined fields, like JSON.stringify', () => {
    expect(canonicalJson({ a: undefined, b: [undefined] })).toBe('{"b":[null]}')
  })
})

describe('idempotentRequestHash', () => {
  const inputs = (asteroidId: string) => ({
    params: undefined,
    query: undefined,
    body: { asteroid_id: asteroidId },
  })

  it('is a SHA-256 in hex, equal for equal inputs on one route', () => {
    const hash = idempotentRequestHash(launch, inputs(asteroidA))
    expect(hash).toMatch(/^[0-9a-f]{64}$/)
    expect(idempotentRequestHash(launch, inputs(asteroidA))).toBe(hash)
  })

  it('differs for another body or another route', () => {
    const hash = idempotentRequestHash(launch, inputs(asteroidA))
    expect(idempotentRequestHash(launch, inputs(asteroidB))).not.toBe(hash)
    expect(idempotentRequestHash(recall, inputs(asteroidA))).not.toBe(hash)
  })
})

describe('readIdempotencyKey', () => {
  it('reads no key when the header is absent', () => {
    expect(readIdempotencyKey({})).toEqual({ success: true, key: null })
  })

  it('reads a valid key', () => {
    expect(readIdempotencyKey({ 'idempotency-key': 'key-1' })).toEqual({
      success: true,
      key: 'key-1',
    })
  })

  it('reports an invalid key with the header as its path', () => {
    for (const value of ['', 'a b', 'k'.repeat(IDEMPOTENCY_KEY_MAX_LENGTH + 1), ['a', 'b']]) {
      const result = readIdempotencyKey({ 'idempotency-key': value })
      expect(result.success, JSON.stringify(value)).toBe(false)
      if (!result.success) {
        expect(result.details[0]?.path).toEqual(['headers', 'idempotency-key'])
      }
    }
  })
})

describe('idempotentRequest', () => {
  it('names the route and checks a stored response with its 200 schema', () => {
    const request = idempotentRequest(launch, 'key-1', {
      params: undefined,
      query: undefined,
      body: { asteroid_id: asteroidA, queue: false },
    })

    expect(request).toMatchObject({ key: 'key-1', route: 'POST /v1/mining/operations' })
    expect(() => request.parseResponse({ not: 'a snapshot' })).toThrow()
  })
})
