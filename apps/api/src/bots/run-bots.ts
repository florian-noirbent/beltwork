import { tryToLead, type LeaderLease } from './leader-lock.js'
import { BotOrchestrator, STEP_INTERVAL_MS } from './orchestrator.js'
import type { BotsDeps } from './play-session.js'
import { waitUnlessAborted } from './session-timer.js'

/** Time between two attempts to lead, for a process that waits behind another. */
const LEAD_RETRY_MS = 15 * 1000

/** How the bots are run. */
export type RunBotsOptions = {
  /** Database whose lock decides which process plays. */
  readonly connectionString: string
  /** Time between two steps. Defaults to `STEP_INTERVAL_MS`. */
  readonly stepIntervalMs?: number
  /** Time between two attempts to lead. Defaults to `LEAD_RETRY_MS`. */
  readonly leadRetryMs?: number
}

/**
 * Plays the bots until it is stopped. Only the process that holds the lock of `tryToLead` plays;
 * any other waits and takes over when that one ends. A leader that loses the lock ends its sessions
 * and waits like the others.
 *
 * @param deps What the bots process works with.
 * @param options The database and the timings.
 * @returns Stops the bots: sessions end as `interrupted` at their next wait, with their state
 *   saved, and the promise resolves once all have ended and the lock is free.
 */
export function runBots(deps: BotsDeps, options: RunBotsOptions): () => Promise<void> {
  const { logger } = deps.services
  const stopping = new AbortController()

  async function lead(lease: LeaderLease): Promise<void> {
    const stop = AbortSignal.any([stopping.signal, lease.lost])
    const orchestrator = new BotOrchestrator(deps, stop)
    do {
      await orchestrator.step()
    } while (await waitUnlessAborted(options.stepIntervalMs ?? STEP_INTERVAL_MS, stop))
    await orchestrator.drain()
  }

  async function run(): Promise<void> {
    let isWaiting = false
    do {
      try {
        const lease = await tryToLead(options.connectionString)
        if (lease !== null) {
          isWaiting = false
          logger.info('bots_leading')
          await lead(lease)
          await lease.release()
          logger.info('bots_lead_ended')
        } else if (!isWaiting) {
          isWaiting = true
          logger.info('bots_waiting_for_lead')
        }
      } catch (error) {
        logger.error({ err: error }, 'bots_lead_failed')
      }
    } while (await waitUnlessAborted(options.leadRetryMs ?? LEAD_RETRY_MS, stopping.signal))
  }

  const finished = run()
  return () => {
    stopping.abort()
    return finished
  }
}
