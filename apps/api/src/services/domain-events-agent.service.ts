import type { AppServices } from '../types/api.js'
import { prefetchDueEventsWindow, processDueDomainEventById } from './domain-events.service.js'
import type { DomainEventRetryPolicy } from './domain-events/retry-policy.js'

const DOMAIN_EVENTS_POLL_INTERVAL_MS = 10_000
const DOMAIN_EVENTS_WINDOW_MS = 10_000
const DOMAIN_EVENTS_BATCH_LIMIT = 200

type QueuedEvent = {
  id: string
  /** Time of the event's next attempt: `next_attempt_at` after a failure, otherwise `due_at`. */
  attemptAtMs: number
}

type DomainEventsAgentOptions = {
  pollIntervalMs?: number
  windowMs?: number
  batchLimit?: number
  /** How a failing handler is retried. Defaults to the processor's default policy. */
  retryPolicy?: DomainEventRetryPolicy
}

/**
 * Starts the in-process event agent. It polls for the events whose next attempt falls within the
 * next window, keeps them in memory and runs each at its attempt time through
 * `processDueDomainEventById`. Each event is processed on its own: an event that throws is logged
 * and the others still run. An event whose handler failed comes back through a later poll at its
 * `next_attempt_at`.
 *
 * @param services App services.
 * @param options Poll interval, window, batch size and retry policy.
 * @returns A function that stops the agent.
 */
export function startDomainEventsAgent(
  services: AppServices,
  options: DomainEventsAgentOptions = {},
) {
  const pollIntervalMs = options.pollIntervalMs ?? DOMAIN_EVENTS_POLL_INTERVAL_MS
  const windowMs = options.windowMs ?? DOMAIN_EVENTS_WINDOW_MS
  const batchLimit = options.batchLimit ?? DOMAIN_EVENTS_BATCH_LIMIT
  const processOptions = options.retryPolicy ? { retryPolicy: options.retryPolicy } : {}

  const queuedEventsById = new Map<string, QueuedEvent>()
  let pollTimer: ReturnType<typeof setInterval> | null = null
  let executionTimer: ReturnType<typeof setTimeout> | null = null
  let isPolling = false
  let isDraining = false
  let isStopped = false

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
    executionTimer = setTimeout(() => {
      void drainDueEvents()
    }, delayMs)
    executionTimer.unref?.()
  }

  async function pollDueEventsWindow() {
    if (isStopped || isPolling) {
      return
    }

    isPolling = true
    try {
      const dueBefore = new Date(services.clock.now().getTime() + windowMs)
      const dueEvents = await prefetchDueEventsWindow(services, dueBefore, batchLimit)

      for (const dueEvent of dueEvents) {
        enqueueEvent(dueEvent.id, dueEvent.attemptAt)
      }

      scheduleNextDueExecution()
    } catch (error) {
      services.logger.error({ err: error }, 'domain_events_agent_poll_failed')
    } finally {
      isPolling = false
    }
  }

  async function drainDueEvents() {
    if (isStopped || isDraining) {
      return
    }

    isDraining = true
    try {
      const nowMs = services.clock.now().getTime()
      const dueEvents = [...queuedEventsById.values()]
        .filter((event) => event.attemptAtMs <= nowMs)
        .sort((a, b) => a.attemptAtMs - b.attemptAtMs)

      for (const dueEvent of dueEvents) {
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
    } finally {
      isDraining = false
      scheduleNextDueExecution()
    }
  }

  pollTimer = setInterval(() => {
    void pollDueEventsWindow()
  }, pollIntervalMs)
  pollTimer.unref?.()
  void pollDueEventsWindow()

  return () => {
    isStopped = true

    if (pollTimer) {
      clearInterval(pollTimer)
      pollTimer = null
    }

    if (executionTimer) {
      clearTimeout(executionTimer)
      executionTimer = null
    }
  }
}
