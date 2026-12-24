import type { Clock } from '../clock.js'

/** A fixed instant, so test results do not depend on the day. */
export const TEST_CLOCK_START = new Date('2026-03-11T18:00:00.000Z')

export type TestClock = Clock & {
  /** Moving it backwards is allowed, to model a skewed process. */
  set(instant: Date): void
  advance(ms: number): void
}

/** It stands still until `set` or `advance` is called. */
export function createTestClock(start: Date = TEST_CLOCK_START): TestClock {
  let currentMs = start.getTime()

  return {
    now: () => new Date(currentMs),
    set(instant) {
      currentMs = instant.getTime()
    },
    advance(ms) {
      currentMs += ms
    },
  }
}
