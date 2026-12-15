import { describe, expect, it } from 'vitest'
import { DEFAULT_DOMAIN_EVENT_RETRY_POLICY, decideAfterFailure } from './retry-policy.js'

describe('decideAfterFailure', () => {
  const policy = { maxAttempts: 6, baseDelayMs: 1_000, maxDelayMs: 5_000 }

  it('doubles the delay after each failure, up to the cap', () => {
    const delays = [0, 1, 2, 3, 4].map((previous) => decideAfterFailure(policy, previous))

    expect(delays).toEqual([
      { kind: 'retry', attempts: 1, delayMs: 1_000 },
      { kind: 'retry', attempts: 2, delayMs: 2_000 },
      { kind: 'retry', attempts: 3, delayMs: 4_000 },
      { kind: 'retry', attempts: 4, delayMs: 5_000 },
      { kind: 'retry', attempts: 5, delayMs: 5_000 },
    ])
  })

  it('parks the event when the failure reaches the last allowed attempt', () => {
    expect(decideAfterFailure(policy, 5)).toEqual({ kind: 'park', attempts: 6 })
    expect(decideAfterFailure({ ...policy, maxAttempts: 1 }, 0)).toEqual({
      kind: 'park',
      attempts: 1,
    })
  })

  it('parks a default-policy event after five failures, about 75 seconds after the first', () => {
    const outcomes = [0, 1, 2, 3, 4].map((previous) =>
      decideAfterFailure(DEFAULT_DOMAIN_EVENT_RETRY_POLICY, previous),
    )
    const waitedMs = outcomes.reduce(
      (total, outcome) => total + (outcome.kind === 'retry' ? outcome.delayMs : 0),
      0,
    )

    expect(outcomes.at(-1)).toEqual({ kind: 'park', attempts: 5 })
    expect(waitedMs).toBe(75_000)
  })
})
