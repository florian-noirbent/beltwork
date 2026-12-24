import type { Random01 } from '../map/placement.js'

/**
 * The same seed gives the same numbers in `[0, 1)` on every platform (FNV-1a, then Mulberry32). It
 * is not cryptographic: who knows the seed can predict every draw.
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

function fnv1a32(text: string): number {
  let hash = 0x811c9dc5
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index)
    hash = Math.imul(hash, 0x01000193)
  }
  return hash >>> 0
}
