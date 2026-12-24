import {
  apiRoutes,
  type DeliveryQuoteResponse,
  type TradeTripCommitResponse,
} from '@beltwork/contracts'
import { callRoute } from '../../api/contractClient'
import { apiErrorCodeOf } from '../../api/errors'
import {
  toContractsSnapshot,
  toLeaderboardPage,
  type ContractsSnapshot,
  type LeaderboardPage,
} from './contractModels'

export type DeliveryLine = {
  contractId: string
  quantity: number
}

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

/** For a trip that leaves now. It binds nobody. */
export function requestDeliveryQuote(
  lines: readonly DeliveryLine[],
): Promise<DeliveryQuoteResponse> {
  return callRoute(apiRoutes.contract.createQuote, {
    body: {
      lines: lines.map((line) => ({ contract_id: line.contractId, quantity: line.quantity })),
    },
  })
}

/**
 * The idempotency key is the one of the confirmation, so a confirmation sent twice commits at most
 * one trip.
 */
export function commitDeliveryTrip(
  lines: readonly DeliveryLine[],
  idempotencyKey: string,
): Promise<TradeTripCommitResponse> {
  return callRoute(apiRoutes.trade.commitTrip, {
    body: {
      destination: 'cycler',
      lines: lines.map((line) => ({
        side: 'deliver' as const,
        contract_id: line.contractId,
        quantity: line.quantity,
      })),
    },
    idempotencyKey,
  })
}
