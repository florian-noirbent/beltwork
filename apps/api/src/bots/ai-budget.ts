import type { TakeAiCall } from '@beltwork/bots'
import type { AppServices } from '../types/api.js'
import { countAiCallsOfDay } from './bot-store.js'

const DAY_MS = 24 * 60 * 60 * 1000

/**
 * The calls that all bots share in one UTC day (`ai.max_calls_per_day`). The first request of a day
 * counts the stored calls, so a restart does not start the budget again. After that the process
 * counts what it hands out, because a call is recorded only once it is answered.
 */
export function createAiBudget(
  services: Pick<AppServices, 'db' | 'clock' | 'logger'>,
  maxCallsPerDay: number,
): TakeAiCall {
  let day: { readonly number: number; readonly counter: Promise<{ used: number }> } | null = null

  return async () => {
    const now = services.clock.now()
    const number = Math.floor(now.getTime() / DAY_MS)
    if (day?.number !== number) {
      day = { number, counter: countAiCallsOfDay(services.db, now).then((used) => ({ used })) }
    }
    const current = day
    try {
      const counter = await current.counter
      if (counter.used >= maxCallsPerDay) {
        return false
      }
      counter.used += 1
      return true
    } catch (error) {
      services.logger.error({ err: error }, 'bot_ai_budget_unavailable')
      // The next request counts again.
      if (day === current) {
        day = null
      }
      return false
    }
  }
}
