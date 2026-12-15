import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { systemClock } from '../clock.js'
import { createTestServices } from '../test/createTestServices.js'
import { createDeferred } from '../test/rowLocks.js'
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

    await stopAgent()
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

    await stopAgent()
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

    await stopAgent()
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

    await stopAgent()
  })

  it('waits for the event in progress when stopped, and starts no other', async () => {
    const services = createAgentServices()
    const dueAt = new Date(Date.now() + 1_000)
    const firstEventRelease = createDeferred<'processed'>()
    vi.mocked(prefetchDueEventsWindow)
      .mockResolvedValueOnce([
        { id: 'event-in-progress', attemptAt: dueAt },
        { id: 'event-not-started', attemptAt: dueAt },
      ])
      .mockResolvedValue([])
    vi.mocked(processDueDomainEventById).mockImplementation((_services, eventId) =>
      eventId === 'event-in-progress' ? firstEventRelease.promise : Promise.resolve('processed'),
    )

    const stopAgent = startDomainEventsAgent(services, { pollIntervalMs: 10_000 })
    await vi.advanceTimersByTimeAsync(1_000)
    expect(vi.mocked(processDueDomainEventById)).toHaveBeenCalledTimes(1)

    let stopped = false
    const stopping = stopAgent().then(() => {
      stopped = true
    })
    await vi.advanceTimersByTimeAsync(0)
    expect(stopped).toBe(false)

    firstEventRelease.resolve('processed')
    await stopping

    expect(vi.mocked(processDueDomainEventById).mock.calls.map((call) => call[1])).toEqual([
      'event-in-progress',
    ])
    await vi.advanceTimersByTimeAsync(30_000)
    expect(vi.mocked(prefetchDueEventsWindow)).toHaveBeenCalledTimes(1)
    expect(vi.mocked(processDueDomainEventById)).toHaveBeenCalledTimes(1)
  })

  it('waits for the poll in progress when stopped, and queues nothing from it', async () => {
    const services = createAgentServices()
    const pollRelease = createDeferred<{ id: string; attemptAt: Date }[]>()
    vi.mocked(prefetchDueEventsWindow).mockReturnValueOnce(pollRelease.promise)

    const stopAgent = startDomainEventsAgent(services, { pollIntervalMs: 10_000 })
    await vi.advanceTimersByTimeAsync(0)

    let stopped = false
    const stopping = stopAgent().then(() => {
      stopped = true
    })
    await vi.advanceTimersByTimeAsync(0)
    expect(stopped).toBe(false)

    pollRelease.resolve([{ id: 'event-late', attemptAt: new Date(Date.now()) }])
    await stopping
    await vi.advanceTimersByTimeAsync(30_000)

    expect(vi.mocked(processDueDomainEventById)).not.toHaveBeenCalled()
  })

  it('resolves at once when stopped while idle', async () => {
    const stopAgent = startDomainEventsAgent(createAgentServices(), { pollIntervalMs: 10_000 })
    await vi.advanceTimersByTimeAsync(0)

    await expect(stopAgent()).resolves.toBeUndefined()
  })

  it('logs its start and its stop once, however often it is stopped', async () => {
    const logger = createTestLogger()
    const stopAgent = startDomainEventsAgent(createTestServices({ clock: systemClock, logger }), {
      pollIntervalMs: 2_000,
    })
    expect(logger.info).toHaveBeenCalledWith(
      { pollIntervalMs: 2_000, windowMs: 10_000 },
      'domain_events_agent_started',
    )

    const first = stopAgent()
    expect(stopAgent()).toBe(first)
    await first

    expect(
      logger.info.mock.calls.filter((call) => call[0] === 'domain_events_agent_stopped'),
    ).toHaveLength(1)
  })

  it('polls at DOMAIN_EVENTS_POLL_INTERVAL_MS of the environment by default', async () => {
    const services = createAgentServices()
    services.env = { ...services.env, DOMAIN_EVENTS_POLL_INTERVAL_MS: 3_000 }

    const stopAgent = startDomainEventsAgent(services)
    await vi.advanceTimersByTimeAsync(6_000)

    expect(vi.mocked(prefetchDueEventsWindow)).toHaveBeenCalledTimes(3)
    await stopAgent()
  })
})
