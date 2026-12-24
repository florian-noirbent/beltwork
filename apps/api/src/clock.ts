/**
 * The time source of the game. ESLint forbids `new Date` and `Date.now` in `services/`, `routes/`
 * and `http/`, so that tests can fix or advance time.
 */
export type Clock = {
  /** A new `Date` on every call. */
  now(): Date
}

export const systemClock: Clock = {
  now: () => new Date(),
}

/**
 * The controllable clock of the end-to-end stack, built only when `TEST_CLOCK_ENABLED` is on. It
 * never moves back, because the game assumes that time does not.
 */
export type OffsetClock = Clock & {
  advance(ms: number): void
  offsetMs(): number
}

/**
 * The offset lives in this process's memory, so every part that must see the same time shares one
 * instance.
 */
export function createOffsetClock(base: Clock = systemClock): OffsetClock {
  let offsetMs = 0
  return {
    now: () => new Date(base.now().getTime() + offsetMs),
    advance(ms) {
      if (!Number.isSafeInteger(ms) || ms <= 0) {
        throw new RangeError(`a clock advance must be a positive whole number of ms, got ${ms}`)
      }
      offsetMs += ms
    },
    offsetMs: () => offsetMs,
  }
}

/**
 * For metrics and log fields. It reads the monotonic clock and is never game time: use `Clock` for
 * that.
 */
export function startStopwatch(): () => number {
  const startedAt = performance.now()
  return () => (performance.now() - startedAt) / 1000
}
