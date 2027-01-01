import { apiRoutes, type TradeTripCommitResponse } from '@beltwork/contracts'
import { callRoute } from '../../api/contractClient'
import { apiErrorCodeOf } from '../../api/errors'
import {
  toContractsSnapshot,
  toLeaderboardPage,
  type ContractsSnapshot,
  type LeaderboardPage,
} from './contractModels'

/** With the hubs, for the names of the issuers. */
export async function fetchContractsSnapshot(
  week: string | null,
): Promise<ContractsSnapshot | null> {
  try {
    const [contracts, hubs] = await Promise.all([
      callRoute(apiRoutes.contract.listContracts, { query: week === null ? {} : { week } }),
      callRoute(apiRoutes.hub.listHubs),
    ])
    return toContractsSnapshot(contracts, hubs)
  } catch (error) {
    if (apiErrorCodeOf(error) === 'contract_week_not_found') {
      return null
    }
    throw error
  }
}

/** The Trade Dock level from which contracts open. */
export async function fetchContractsGateLevel(): Promise<number> {
  const response = await callRoute(apiRoutes.contract.listContracts, { query: {} })
  return response.delivery_gate.min_trade_dock_level
}

export async function fetchLeaderboardPage(
  contractId: string,
  cursor: string | null,
): Promise<LeaderboardPage> {
  const response = await callRoute(apiRoutes.contract.getLeaderboard, {
    params: { contractId },
    query: cursor === null ? {} : { cursor },
  })
  return toLeaderboardPage(response)
}

/**
 * A retry after a lost answer sends the same idempotency key, so it commits at most one trip.
 */
export function commitDeliveryTrip(
  contractId: string,
  quantity: number,
  idempotencyKey: string,
): Promise<TradeTripCommitResponse> {
  return callRoute(apiRoutes.trade.commitTrip, {
    body: {
      destination: 'cycler',
      lines: [{ side: 'deliver', contract_id: contractId, quantity }],
    },
    idempotencyKey,
  })
}
