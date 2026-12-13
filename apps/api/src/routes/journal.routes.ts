import { apiRoutes } from '@beltwork/contracts'
import type { FastifyInstance } from 'fastify'
import { registerContractRoute, type ContractRouteHandler } from '../http/contract-route.js'
import { requireSession } from '../http/session.js'
import { invalidPayload } from '../http/validation.js'
import {
  decodeJournalCursor,
  getJournalEventsForPlayer,
  type JournalEventsCursor,
} from '../services/journal.service.js'
import type { AppServices, ResolvedAuthSession } from '../types/api.js'

const routes = apiRoutes.journal

export function registerJournalRoutes(app: FastifyInstance, services: AppServices): void {
  const handleJournalEvents: ContractRouteHandler<
    typeof routes.listEvents,
    ResolvedAuthSession
  > = async (_request, reply, { auth, query }) => {
    let cursor: JournalEventsCursor | null = null
    if (query.cursor) {
      try {
        cursor = decodeJournalCursor(query.cursor)
      } catch {
        return reply
          .code(400)
          .send(
            invalidPayload([
              { code: 'custom', path: ['cursor'], message: 'Invalid journal cursor' },
            ]),
          )
      }
    }

    return getJournalEventsForPlayer(services, auth.playerId, {
      dateRange: query.date_range,
      importance: query.importance,
      eventTypes: query.event_type,
      cursor,
    })
  }

  registerContractRoute(app, routes.listEvents, handleJournalEvents, requireSession(services))
}
