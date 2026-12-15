import type { AppServices } from '../types/api.js'
import { prefetchDueEventsWindow, processDueDomainEventById } from './domain-events.service.js'
import type { DomainEventRetryPolicy } from './domain-events/retry-policy.js'

const DOMAIN_EVENTS_WINDOW_MS = 10_000
const DOMAIN_EVENTS_BATCH_LIMIT = 200

type QueuedEvent = {
  id: string
  /** Time of the event's next attempt: `next_attempt_at` after a failure, otherwise `due_at`. */
  attemptAtMs: number
}

type DomainEventsAgentOptions = {
  /** Time between two polls. Defaults to `DOMAIN_EVENTS_POLL_INTERVAL_MS` of the environment. */
  pollIntervalMs?: number
  windowMs?: number
  batchLimit?: number
  /** How a failing handler is retried. Defaults to the processor's default policy. */
  retryPolicy?: DomainEventRetryPolicy
  /**
   * Whether the agent's poll timer keeps the Node process alive. Defaults to `false`, for a
   * process that something else keeps alive (the API's HTTP server, a test runner). The worker
   * sets it, since the agent is all it runs.
   */
  keepProcessAlive?: boolean
}

/**
 * Stops the agent: no poll and no event starts after the call. Resolves once the poll and the
 * event in progress, if any, have finished, so the caller can then close the database pool, and
 * logs `domain_events_agent_stopped`. Events queued in memory but not started stay pending in the
 * database, where a running agent finds them on its next poll. Calling it again returns the same
 * promise.
 */
export type StopDomainEventsAgent = () => Promise<void>

/**
 * Starts the domain event agent, in the calling process (the worker, or the API when
 * `RUN_WORKER_IN_PROCESS` is on). It polls for the events whose next attempt falls within the
 * next window, keeps them in memory and runs each at its attempt time through
 * `processDueDomainEventById`. Each event is processed on its own: an event that throws is logged
 * and the others still run. An event whose handler failed comes back through a later poll at its
 * `next_attempt_at`.
 *
 * Several agents may run at once, in one process or in several: the processor claims each event
 * under its locks, so an event runs once whichever agent reaches it first.
 *
 * @param services App services.
 * @param options Poll interval, window, batch size, retry policy and whether to keep the process
 *   alive.
 * @returns A function that stops the agent (`StopDomainEventsAgent`).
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
  /** The poll in progress, if any. */
  let currentPoll: Promise<void> | null = null
  /** The drain in progress, if any. */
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
