/** The wait after a failed attempt is `baseDelayMs * 2^(attempts - 1)`, capped at `maxDelayMs`. */
export type DomainEventRetryPolicy = {
  /** Failed attempts after which the event is parked, at least 1. */
  maxAttempts: number
  baseDelayMs: number
  maxDelayMs: number
}

/**
 * Retries after 5, 10, 20 and 40 seconds, then parks the event about 75 seconds after its first
 * attempt.
 */
export const DEFAULT_DOMAIN_EVENT_RETRY_POLICY: DomainEventRetryPolicy = {
  maxAttempts: 5,
  baseDelayMs: 5_000,
  maxDelayMs: 300_000,
}

type DomainEventFailureOutcome =
  { kind: 'retry'; attempts: number; delayMs: number } | { kind: 'park'; attempts: number }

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
