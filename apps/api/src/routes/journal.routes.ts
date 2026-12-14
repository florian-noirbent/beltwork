import { apiRoutes } from '@beltwork/contracts'
import type { FastifyInstance } from 'fastify'
import { ApiError } from '../errors/api-error.js'
import { registerContractRoute, type ContractRouteHandler } from '../http/contract-route.js'
import { requireSession } from '../http/session.js'
import {
  decodeJournalCursor,
  getJournalEventsForPlayer,
  type JournalEventsCursor,
} from '../services/journal.service.js'
import type { AppServices, ResolvedAuthSession } from '../types/api.js'

const routes = apiRoutes.journal

/**
 * Decodes the `cursor` query parameter.
 *
 * @param rawCursor Value of the parameter, if sent.
 * @returns The cursor, or `null` for the first page.
 * @throws ApiError `invalid_payload` when the cursor cannot be decoded.
 */
function parseJournalCursor(rawCursor: string | undefined): JournalEventsCursor | null {
  if (!rawCursor) {
    return null
  }

  const cursor = decodeJournalCursor(rawCursor)
  if (!cursor) {
    throw new ApiError('invalid_payload', [
      { code: 'custom', path: ['cursor'], message: 'Invalid journal cursor' },
    ])
  }

  return cursor
}

export function registerJournalRoutes(app: FastifyInstance, services: AppServices): void {
  const handleJournalEvents: ContractRouteHandler<typeof routes.listEvents, ResolvedAuthSession> = (
    _request,
    _reply,
    { auth, query },
  ) =>
    getJournalEventsForPlayer(services, auth.playerId, {
      dateRange: query.date_range,
      importance: query.importance,
      eventTypes: query.event_type,
      cursor: parseJournalCursor(query.cursor),
    })

  registerContractRoute(app, routes.listEvents, handleJournalEvents, requireSession(services))
}
