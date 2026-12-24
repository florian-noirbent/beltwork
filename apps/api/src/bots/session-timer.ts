import type { SessionTimer } from '@beltwork/bots'
import { setTimeout as delay } from 'node:timers/promises'
import type { Clock } from '../clock.js'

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

export function createSessionTimer(clock: Clock, stop: AbortSignal): SessionTimer {
  const now = () => clock.now().getTime()
  return { now, sleepUntil: (at) => waitUnlessAborted(at - now(), stop) }
}
