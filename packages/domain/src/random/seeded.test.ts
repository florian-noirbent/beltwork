import * as fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { seededRandom01 } from './seeded.js'

function take(seed: string, count: number): number[] {
  const random01 = seededRandom01(seed)
  return Array.from({ length: count }, () => random01())
}

describe('seededRandom01', () => {
  it('gives a fixed sequence for a fixed seed', () => {
    // Pinned, so that a change of the generator, which would move every cycler path, shows up.
    expect(take('beltwork', 3)).toEqual(PINNED_BELTWORK_SEQUENCE)
  })

  it('gives the same sequence for the same seed and numbers in [0, 1)', async () => {
    await fc.assert(
      fc.property(fc.string(), (seed) => {
        const first = take(seed, 20)
        expect(take(seed, 20)).toEqual(first)
        for (const value of first) {
          expect(value).toBeGreaterThanOrEqual(0)
          expect(value).toBeLessThan(1)
        }
      }),
    )
  })

  it('gives different sequences for different seeds', () => {
    expect(take('cycler:1', 4)).not.toEqual(take('cycler:2', 4))
  })

  it('spreads its numbers evenly over [0, 1)', () => {
    const counts = Array.from({ length: 10 }, () => 0)
    for (const value of take('spread', 100_000)) {
      counts[Math.floor(value * 10)]! += 1
    }
    for (const count of counts) {
      expect(count).toBeGreaterThan(9_500)
      expect(count).toBeLessThan(10_500)
    }
  })
})

const PINNED_BELTWORK_SEQUENCE = [0.5088042612187564, 0.266418581828475, 0.2023051765281707]
