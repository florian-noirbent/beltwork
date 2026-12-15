import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { systemClock } from '../clock.js'
import { createTestServices } from '../test/createTestServices.js'
import { createTestLogger } from '../test/testLogger.js'

vi.mock('./domain-events.service.js', () => ({
  prefetchDueEventsWindow: vi.fn(),
  processDueDomainEventById: vi.fn(),
}))

import { startDomainEventsAgent } from './domain-events-agent.service.js'
import { prefetchDueEventsWindow, processDueDomainEventById } from './domain-events.service.js'

/**
 * The agent schedules real timers, so it runs on the system clock here. Vitest's fake timers also
 * fake `Date`, which moves the system clock with them.
 */
function createAgentServices() {
  return createTestServices({ clock: systemClock })
}

describe('startDomainEventsAgent', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-03-11T18:00:00.000Z'))
    vi.mocked(prefetchDueEventsWindow).mockResolvedValue([])
    vi.mocked(processDueDomainEventById).mockResolvedValue('processed')
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.clearAllMocks()
  })

  it('prefetches 10-second windows and executes events at due time', async () => {
    const services = createAgentServices()
    const firstDueAt = new Date(Date.now() + 5_000)

    vi.mocked(prefetchDueEventsWindow)
      .mockResolvedValueOnce([{ id: 'event-1', attemptAt: firstDueAt }])
      .mockResolvedValue([])

    const stopAgent = startDomainEventsAgent(services, {
      pollIntervalMs: 10_000,
      windowMs: 10_000,
    })

    await vi.advanceTimersByTimeAsync(0)
    expect(vi.mocked(prefetchDueEventsWindow)).toHaveBeenCalledTimes(1)

    await vi.advanceTimersByTimeAsync(4_999)
    expect(vi.mocked(processDueDomainEventById)).toHaveBeenCalledTimes(0)

    await vi.advanceTimersByTimeAsync(1)
    expect(vi.mocked(processDueDomainEventById)).toHaveBeenCalledTimes(1)

    await vi.advanceTimersByTimeAsync(10_000)
    expect(vi.mocked(prefetchDueEventsWindow)).toHaveBeenCalledTimes(2)

    stopAgent()
  })

  it('deduplicates queued events across polls before execution', async () => {
    const services = createAgentServices()
    const dueAt = new Date(Date.now() + 4_000)
    let pollCount = 0

    vi.mocked(prefetchDueEventsWindow).mockImplementation(() => {
      pollCount += 1
      return Promise.resolve(pollCount <= 3 ? [{ id: 'event-dedup', attemptAt: dueAt }] : [])
    })

    const stopAgent = startDomainEventsAgent(services, {
      pollIntervalMs: 1_000,
      windowMs: 10_000,
    })

    await vi.advanceTimersByTimeAsync(6_000)

    expect(vi.mocked(processDueDomainEventById)).toHaveBeenCalledTimes(1)
    expect(vi.mocked(processDueDomainEventById)).toHaveBeenCalledWith(services, 'event-dedup', {})

    stopAgent()
  })

  it('keeps processing the other due events when one of them throws', async () => {
    const logger = createTestLogger()
    const services = createTestServices({ clock: systemClock, logger })
    const dueAt = new Date(Date.now() + 1_000)
    const error = new Error('database unreachable')

    vi.mocked(prefetchDueEventsWindow)
      .mockResolvedValueOnce([
        { id: 'event-throws', attemptAt: dueAt },
        { id: 'event-runs', attemptAt: new Date(dueAt.getTime() + 1) },
      ])
      .mockResolvedValue([])
    vi.mocked(processDueDomainEventById).mockImplementation((_services, eventId) =>
      eventId === 'event-throws' ? Promise.reject(error) : Promise.resolve('processed'),
    )

    const stopAgent = startDomainEventsAgent(services, { pollIntervalMs: 10_000 })
    await vi.advanceTimersByTimeAsync(1_001)

    expect(vi.mocked(processDueDomainEventById).mock.calls.map((call) => call[1])).toEqual([
      'event-throws',
      'event-runs',
    ])
    expect(logger.error).toHaveBeenCalledWith(
      { err: error, eventId: 'event-throws' },
      'domain_event_processing_failed',
    )

    stopAgent()
  })

  it('passes its retry policy to the processor', async () => {
    const services = createAgentServices()
    const retryPolicy = { maxAttempts: 2, baseDelayMs: 1, maxDelayMs: 1 }
    vi.mocked(prefetchDueEventsWindow)
      .mockResolvedValueOnce([{ id: 'event-policy', attemptAt: new Date(Date.now()) }])
      .mockResolvedValue([])

    const stopAgent = startDomainEventsAgent(services, { pollIntervalMs: 10_000, retryPolicy })
    await vi.advanceTimersByTimeAsync(0)

    expect(vi.mocked(processDueDomainEventById)).toHaveBeenCalledWith(services, 'event-policy', {
      retryPolicy,
    })

    stopAgent()
  })
})
