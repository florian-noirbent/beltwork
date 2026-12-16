import { describe, expect, it } from 'vitest'
import { createOffsetClock } from './clock.js'
import { createTestClock, TEST_CLOCK_START } from './test/testClock.js'

describe('createOffsetClock', () => {
  it('reads like its base clock until it is advanced', () => {
    const base = createTestClock()
    const clock = createOffsetClock(base)

    expect(clock.now()).toEqual(TEST_CLOCK_START)
    expect(clock.offsetMs()).toBe(0)

    base.advance(5_000)
    expect(clock.now()).toEqual(new Date(TEST_CLOCK_START.getTime() + 5_000))
  })

  it('adds every advance to the base time', () => {
    const base = createTestClock()
    const clock = createOffsetClock(base)

    clock.advance(60_000)
    clock.advance(3_600_000)

    expect(clock.offsetMs()).toBe(3_660_000)
    expect(clock.now()).toEqual(new Date(TEST_CLOCK_START.getTime() + 3_660_000))
    base.advance(1_000)
    expect(clock.now()).toEqual(new Date(TEST_CLOCK_START.getTime() + 3_661_000))
  })

  it.each([0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY])(
    'refuses an advance of %s ms and keeps its offset',
    (ms) => {
      const clock = createOffsetClock(createTestClock())
      clock.advance(1_000)

      expect(() => {
        clock.advance(ms)
      }).toThrow(RangeError)
      expect(clock.offsetMs()).toBe(1_000)
    },
  )

  it('runs on the system clock by default', () => {
    const clock = createOffsetClock()
    clock.advance(86_400_000)

    const expectedMs = Date.now() + 86_400_000
    expect(Math.abs(clock.now().getTime() - expectedMs)).toBeLessThan(1_000)
  })
})
