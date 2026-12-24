import type { AppServices } from '../types/api.js'
import { prefetchDueEventsWindow, processDueDomainEventById } from './domain-events.service.js'
import type { DomainEventRetryPolicy } from './domain-events/retry-policy.js'

const DOMAIN_EVENTS_WINDOW_MS = 10_000
const DOMAIN_EVENTS_BATCH_LIMIT = 200

type QueuedEvent = {
  id: string
  /** `next_attempt_at` after a failure, otherwise `due_at`. */
  attemptAtMs: number
}

type DomainEventsAgentOptions = {
  /** `DOMAIN_EVENTS_POLL_INTERVAL_MS` by default. */
  pollIntervalMs?: number
  windowMs?: number
  batchLimit?: number
  retryPolicy?: DomainEventRetryPolicy
  /**
   * Whether the poll timer keeps the Node process alive. `false` by default. The worker sets it,
   * since the agent is all it runs.
   */
  keepProcessAlive?: boolean
}

/**
 * No poll and no event starts after the call. It resolves once the work in progress has finished,
 * so the caller can then close the database pool. Queued events stay pending in the database.
 * Calling it again returns the same promise.
 */
type StopDomainEventsAgent = () => Promise<void>

/**
 * Polls for the events that fall due within the next window, keeps them in memory and runs each at
 * its attempt time. Several agents may run at once: the processor claims each event under its
 * locks, so an event runs once.
 */
export function startDomainEventsAgent(
  services: AppServices,
  options: DomainEventsAgentOptions = {},
): StopDomainEventsAgent {
  const pollIntervalMs = options.pollIntervalMs ?? services.env.DOMAIN_EVENTS_POLL_INTERVAL_MS
  const windowMs = options.windowMs ?? DOMAIN_EVENTS_WINDOW_MS
  const batchLimit = options.batchLimit ?? DOMAIN_EVENTS_BATCH_LIMIT
  const processOptions = options.retryPolicy ? { retryPolicy: options.retryPolicy } : {}

  const queuedEventsById = new Map<string, QueuedEvent>()
  let pollTimer: ReturnType<typeof setInterval> | null = null
  let executionTimer: ReturnType<typeof setTimeout> | null = null
  let isStopped = false
  let currentPoll: Promise<void> | null = null
  let currentDrain: Promise<void> | null = null

  function enqueueEvent(eventId: string, attemptAt: Date) {
    const attemptAtMs = attemptAt.getTime()
    const existing = queuedEventsById.get(eventId)
    if (!existing || attemptAtMs < existing.attemptAtMs) {
      queuedEventsById.set(eventId, { id: eventId, attemptAtMs })
    }
  }

  function scheduleNextDueExecution() {
    if (isStopped) {
      return
    }

    if (executionTimer) {
      clearTimeout(executionTimer)
      executionTimer = null
    }

    if (queuedEventsById.size === 0) {
      return
    }

    let earliestAttemptAtMs = Number.POSITIVE_INFINITY
    for (const queuedEvent of queuedEventsById.values()) {
      earliestAttemptAtMs = Math.min(earliestAttemptAtMs, queuedEvent.attemptAtMs)
    }

    const delayMs = Math.max(0, earliestAttemptAtMs - services.clock.now().getTime())
    executionTimer = setTimeout(drainDueEvents, delayMs)
    executionTimer.unref?.()
  }

  function pollDueEventsWindow() {
    if (isStopped || currentPoll) {
      return
    }

    currentPoll = runPoll().finally(() => {
      currentPoll = null
    })
  }

  async function runPoll() {
    try {
      const dueBefore = new Date(services.clock.now().getTime() + windowMs)
      const dueEvents = await prefetchDueEventsWindow(services, dueBefore, batchLimit)

      for (const dueEvent of dueEvents) {
        enqueueEvent(dueEvent.id, dueEvent.attemptAt)
      }

      scheduleNextDueExecution()
    } catch (error) {
      services.logger.error({ err: error }, 'domain_events_agent_poll_failed')
    }
  }

  function drainDueEvents() {
    if (isStopped || currentDrain) {
      return
    }

    currentDrain = runDrain().finally(() => {
      currentDrain = null
      scheduleNextDueExecution()
    })
  }

  async function runDrain() {
    try {
      const nowMs = services.clock.now().getTime()
      const dueEvents = [...queuedEventsById.values()]
        .filter((event) => event.attemptAtMs <= nowMs)
        .sort((a, b) => a.attemptAtMs - b.attemptAtMs)

      for (const dueEvent of dueEvents) {
        if (isStopped) {
          return
        }
        queuedEventsById.delete(dueEvent.id)

        try {
          await processDueDomainEventById(services, dueEvent.id, processOptions)
        } catch (error) {
          services.logger.error(
            { err: error, eventId: dueEvent.id },
            'domain_event_processing_failed',
          )
        }
      }
    } catch (error) {
      services.logger.error({ err: error }, 'domain_events_agent_drain_failed')
    }
  }

  pollTimer = setInterval(pollDueEventsWindow, pollIntervalMs)
  if (!options.keepProcessAlive) {
    pollTimer.unref?.()
  }
  pollDueEventsWindow()
  services.logger.info({ pollIntervalMs, windowMs }, 'domain_events_agent_started')

  let stopping: Promise<void> | null = null
  async function stop() {
    isStopped = true

    if (pollTimer) {
      clearInterval(pollTimer)
      pollTimer = null
    }

    if (executionTimer) {
      clearTimeout(executionTimer)
      executionTimer = null
    }

    await Promise.all([currentPoll, currentDrain])
    services.logger.info('domain_events_agent_stopped')
  }

  return () => (stopping ??= stop())
}
