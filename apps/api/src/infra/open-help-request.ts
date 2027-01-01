import type { OpenHelpRequest } from '@beltwork/contracts'
import { and, eq, gt, isNull, type SQL } from 'drizzle-orm'
import { helpRequests, stations } from '../db/schema.js'

/** What the map shows of an open help request. `null` as a whole when the left join finds none. */
export const openHelpRequestColumns = {
  id: helpRequests.id,
  resources: helpRequests.resources,
  reputation: helpRequests.reputation,
  expiresAt: helpRequests.expiresAt,
}

/** Nobody has sent the crate, and the request has not expired. */
export function isOpenHelpRequest(at: number): SQL | undefined {
  return and(isNull(helpRequests.sentAt), gt(helpRequests.expiresAt, new Date(at)))
}

/** For a left join: a player has at most one. */
export function isOpenHelpRequestOfStation(at: number): SQL | undefined {
  return and(eq(helpRequests.playerId, stations.playerId), isOpenHelpRequest(at))
}

export function toOpenHelpRequest({
  expiresAt,
  ...request
}: Omit<OpenHelpRequest, 'expires_at'> & { expiresAt: Date }): OpenHelpRequest {
  return { ...request, expires_at: expiresAt.toISOString() }
}
