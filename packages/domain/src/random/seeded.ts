import type { Random01 } from '../map/placement.js'

/**
 * A seeded random source: the same seed always gives the same sequence of numbers in `[0, 1)`, on
 * every platform. The seed is hashed to 32 bits with FNV-1a over its UTF-16 code units, and the
 * sequence is Mulberry32 from that state. Both use only 32-bit integer arithmetic (`Math.imul`,
 * shifts and `xor`) and one exact division by `2^32`, so the API, the browser and the harness get
 * the same numbers. It is not a cryptographic generator: a player who knows the seed can predict
 * every draw, which is acceptable for the cycler's path (ADR-0011, section 13, "Knowing the
 * path").
 *
 * @param seed Any string, such as `"<cycler.seed>:<opens_at>"`.
 * @returns A source that returns the next number of the sequence on each call.
 */
export function seededRandom01(seed: string): Random01 {
  let state = fnv1a32(seed)
  return () => {
    state = (state + 0x6d2b79f5) | 0
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state)
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4_294_967_296
  }
}

/** FNV-1a, 32 bits, over the UTF-16 code units of a string. */
function fnv1a32(text: string): number {
  let hash = 0x811c9dc5
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index)
    hash = Math.imul(hash, 0x01000193)
  }
  return hash >>> 0
}
