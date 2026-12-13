import type { Clock } from '../clock.js'

/** Default start of a test clock: a fixed instant, so test results do not depend on the day. */
export const TEST_CLOCK_START = new Date('2026-03-11T18:00:00.000Z')

/** A `Clock` that stands still until the test moves it. */
export type TestClock = Clock & {
  /** Moves the clock to `instant`. Moving it backwards is allowed, to model a skewed process. */
  set(instant: Date): void
  /** Moves the clock forward by `ms` milliseconds. */
  advance(ms: number): void
}

/**
 * Creates a controllable clock for tests. It returns the same instant until `set` or `advance`
 * is called, so a test never waits on real time.
 *
 * @param start Initial instant. Defaults to `TEST_CLOCK_START`.
 * @returns The test clock.
 */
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
