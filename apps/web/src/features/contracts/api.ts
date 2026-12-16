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

/**
 * The calls of the contracts page and of the trip to the Aldrin Cycler. Each response is parsed
 * with its route contract (see `api/contractClient.ts` for the errors these throw).
 */

/** One delivery line: a contract of the current week and the units to deliver. */
export type DeliveryLine = {
  contractId: string
  quantity: number
}

/**
 * Loads a contract week with its contracts, and the hubs for the names of the issuers, in
 * parallel.
 *
 * @param week A UTC date (`YYYY-MM-DD`) of the wanted week, or `null` for the current week.
 * @returns The snapshot, or `null` when the API has no such week (`404 contract_week_not_found`).
 */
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

/**
 * Loads the Trade Dock level from which contracts open (decision D30), as the API reports it.
 *
 * @returns `min_trade_dock_level`.
 */
export async function fetchContractsGateLevel(): Promise<number> {
  const response = await callRoute(apiRoutes.contract.listContracts, { query: {} })
  return response.delivery_gate.min_trade_dock_level
}

/**
 * Loads one page of a contract's participation leaderboard.
 *
 * @param contractId The contract.
 * @param cursor The `nextCursor` of the previous page, or `null` for the first page.
 * @returns The page.
 */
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
 * Asks the API to estimate a delivery trip that leaves now: the reward of each line and the
 * meeting with the cycler. It binds nobody.
 *
 * @param lines The lines, each contract at most once.
 * @returns The parsed quote.
 */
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
 * Commits a delivery trip to the week's cycler. The idempotency key is the one of the
 * confirmation, so a confirmation sent twice commits at most one trip.
 *
 * @param lines The lines.
 * @param idempotencyKey The key of the confirmation.
 * @returns The trip as committed and the balances after it.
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
