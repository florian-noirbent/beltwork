/**
 * Source of the current time for services, handlers and routes.
 *
 * Code that needs "now" reads it from the `Clock` in `AppServices` instead of calling
 * `new Date()` or `Date.now()`, so tests can fix or advance time and nothing depends on when the
 * code happens to run. ESLint enforces this in `services/`, `routes/` and `http/`.
 */
export type Clock = {
  /** Current instant, as a new `Date` on every call. */
  now(): Date
}

/**
 * The real wall clock. The composition root (`server.ts`) injects it unless a test passes its
 * own clock.
 */
export const systemClock: Clock = {
  now: () => new Date(),
}

/**
 * A clock that runs with a base clock plus an offset that only grows: the controllable clock of the
 * end-to-end stack (roadmap item `P8-04`). `POST /v1/test/clock/advance` calls `advance`, and the
 * composition root builds one only when `TEST_CLOCK_ENABLED` is on (`createAppServices`). It never
 * moves back, because the game assumes that time does not (a settle never moves a station back, and
 * `last_seen_at` never decreases).
 */
export type OffsetClock = Clock & {
  /**
   * Moves the clock forward.
   *
   * @param ms Milliseconds to add to the offset: a positive whole number.
   * @throws RangeError when `ms` is not a positive whole number.
   */
  advance(ms: number): void
  /** The milliseconds added so far to the base clock. */
  offsetMs(): number
}

/**
 * Creates an `OffsetClock` with an offset of zero: it reads like `base` until `advance` is called.
 * The offset lives in this process's memory only, so every part of the game that must see the
 * same time (the routes and the domain event agent) has to share this one instance.
 *
 * @param base Clock the offset is added to. Defaults to the system clock.
 * @returns The clock.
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
 * Starts measuring elapsed time, for metrics and log fields such as a handler's duration. It
 * reads Node's monotonic clock, which never jumps when the system time is changed, and it is
 * never game time: nothing the game stores or decides may depend on it. Use `Clock` for "now".
 *
 * @returns A function that returns the seconds elapsed since the call.
 */
export function startStopwatch(): () => number {
  const startedAt = performance.now()
  return () => (performance.now() - startedAt) / 1000
}
