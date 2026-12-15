/**
 * How the event processor retries a handler that throws. After each failed attempt the event
 * waits `baseDelayMs * 2^(attempts - 1)`, capped at `maxDelayMs`, and the attempt that makes
 * `attempts` reach `maxAttempts` parks the event (`failed_at`) instead.
 */
export type DomainEventRetryPolicy = {
  /** Failed attempts after which the event is parked. At least 1. */
  maxAttempts: number
  /** Delay after the first failure, in milliseconds. */
  baseDelayMs: number
  /** Longest delay between two attempts, in milliseconds. */
  maxDelayMs: number
}

/**
 * Default policy: five attempts, 5 seconds after the first failure, then 10, 20 and 40 seconds,
 * never more than 5 minutes. A handler that fails five times is parked about 75 seconds after its
 * first attempt.
 */
export const DEFAULT_DOMAIN_EVENT_RETRY_POLICY: DomainEventRetryPolicy = {
  maxAttempts: 5,
  baseDelayMs: 5_000,
  maxDelayMs: 300_000,
}

/** What the processor does with an event after a failed attempt. */
export type DomainEventFailureOutcome =
  { kind: 'retry'; attempts: number; delayMs: number } | { kind: 'park'; attempts: number }

/**
 * Decides what follows a failed attempt.
 *
 * @param policy Retry policy.
 * @param previousAttempts Failed attempts recorded before this one.
 * @returns `retry` with the new attempt count and the delay before the next attempt, or `park`
 *   when the new count reaches `maxAttempts`.
 */
export function decideAfterFailure(
  policy: DomainEventRetryPolicy,
  previousAttempts: number,
): DomainEventFailureOutcome {
  const attempts = previousAttempts + 1
  if (attempts >= policy.maxAttempts) {
    return { kind: 'park', attempts }
  }

  const delayMs = Math.min(policy.maxDelayMs, policy.baseDelayMs * 2 ** (attempts - 1))
  return { kind: 'retry', attempts, delayMs }
}
