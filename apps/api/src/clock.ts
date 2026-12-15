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
