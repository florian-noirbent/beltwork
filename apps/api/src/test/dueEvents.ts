import { processDueDomainEventsOnce } from '../services/domain-events.service.js'
import type { AppServices } from '../types/api.js'

/**
 * As a running worker would. It repeats until a pass handles none, because handling a row may make
 * another one due.
 */
export async function runDueEvents(services: AppServices): Promise<void> {
  while ((await processDueDomainEventsOnce(services)) > 0) {
    // The next pass reads the rows that this one rescheduled.
  }
}
