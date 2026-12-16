import { processDueDomainEventsOnce } from '../services/domain-events.service.js'
import type { AppServices } from '../types/api.js'

/**
 * Runs every due domain event at the services' clock time, as a running worker would: it passes
 * over the due rows until a pass handles none, because handling a row may make another one due (a
 * settle moves a station's wake row to its next change).
 *
 * @param services The services whose clock and database the worker uses.
 */
export async function runDueEvents(services: AppServices): Promise<void> {
  while ((await processDueDomainEventsOnce(services)) > 0) {
    // The next pass reads the rows that this one rescheduled.
  }
}
