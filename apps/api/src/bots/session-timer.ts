import type { SessionTimer } from '@beltwork/bots'
import { setTimeout as delay } from 'node:timers/promises'
import type { Clock } from '../clock.js'

/**
 * Waits, unless the signal ends the wait.
 *
 * @param ms Milliseconds to wait. Nothing is waited for zero or less.
 * @param signal Ends the wait at once when it aborts.
 * @returns `false` when the signal has aborted.
 */
export async function waitUnlessAborted(ms: number, signal: AbortSignal): Promise<boolean> {
  if (ms > 0 && !signal.aborted) {
    try {
      await delay(ms, undefined, { signal })
    } catch (error) {
      if (!signal.aborted) {
        throw error
      }
    }
  }
  return !signal.aborted
}

/**
 * The clock of a bot session: the process's clock, and waits that end when the bots stop.
 *
 * @param clock Clock of the process.
 * @param stop Aborts when the session must end.
 * @returns The timer.
 */
export function createSessionTimer(clock: Clock, stop: AbortSignal): SessionTimer {
  const now = () => clock.now().getTime()
  return { now, sleepUntil: (at) => waitUnlessAborted(at - now(), stop) }
}
