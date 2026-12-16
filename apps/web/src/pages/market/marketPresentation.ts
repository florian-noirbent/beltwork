import type { ApiErrorCode, HubOperator } from '@beltwork/contracts'
import { apiErrorCodeOf } from '../../api/errors'
import type {
  MarketCommodity,
  MarketTrip,
  MarketTripLine,
} from '../../features/market/marketModels'
import type { QuantityLimitCode } from '../../features/market/tradeErrors'
import { formatDurationMs, formatUnits } from './marketFormat'

/** Texts of the market page that depend on its data. */

const HUB_OPERATOR_NAMES: Readonly<Record<HubOperator, string>> = {
  mars: 'Mars',
  moon: 'Moon',
}

/**
 * The name of who runs a hub.
 *
 * @param operator The operator of the hub.
 * @returns `Mars` or `Moon`.
 */
export function hubOperatorName(operator: HubOperator): string {
  return HUB_OPERATOR_NAMES[operator]
}

/**
 * Why the hub buys none of a commodity: it never buys it, or its stock is full.
 *
 * @param commodity The commodity.
 * @returns The mark, or `null` when the hub buys it.
 */
export function notBoughtMark(commodity: MarketCommodity): string | null {
  if (!commodity.hubBuys) {
    return 'Not bought here'
  }
  return commodity.maxSaleUnits === 0 ? 'Stock full: not buying' : null
}

/**
 * Why the hub sells none of a commodity: its stock is empty.
 *
 * @param commodity The commodity.
 * @returns The mark, or `null` when the hub sells it.
 */
export function notSoldMark(commodity: MarketCommodity): string | null {
  return commodity.maxPurchaseUnits === 0 ? 'Stock empty: not selling' : null
}

/**
 * Why a line does not fit, and the largest quantity that does: the text beside a line that a
 * quantity cap refused. Each cap has its own text, because what the player can do differs: wait
 * for the hub's stock to move, split the line over several trips, or wait for the buy window
 * (ADR-0013).
 *
 * @param cap The cap that refused the line: the code of the refusal.
 * @param maxQuantity The largest quantity the cap allows, which may be zero.
 * @returns The text to show.
 */
export function quantityLimitMessage(cap: QuantityLimitCode, maxQuantity: number): string {
  switch (cap) {
    case 'hub_stock_limit':
      return maxQuantity > 0
        ? `The hub can take at most ${formatUnits(maxQuantity)} now.`
        : 'The hub takes none now.'
    case 'trade_size_limit':
      return `One line moves at most ${formatUnits(maxQuantity)} of this commodity at this hub. Send the rest on another trip.`
    case 'player_buy_limit':
      return maxQuantity > 0
        ? `You have nearly reached your buy limit for this commodity at this hub: at most ${formatUnits(maxQuantity)} more for now.`
        : 'You have reached your buy limit for this commodity at this hub. It frees up as your earlier purchases age; other hubs are not affected.'
  }
}

const ERROR_MESSAGES: Partial<Record<ApiErrorCode, string>> = {
  trade_dock_required: 'Your station needs a Trade Dock to trade.',
  no_free_freighter: 'Every freighter is away. Wait for one to come home.',
  cargo_capacity_exceeded: 'A leg carries more than the freighter holds.',
  commodity_not_traded: 'The hub does not trade one of these commodities.',
  insufficient_inventory: 'Your station does not hold the goods of this trip.',
  insufficient_funds: 'Your wallet cannot pay for the purchases.',
  storage_full: 'Your storage cannot hold the goods bought.',
  zero_proceeds: 'A sale would pay nothing once the commission is taken.',
  rate_limited: 'Too many market requests. Wait a moment and try again.',
  hub_not_found: 'This hub is no longer open.',
  station_not_found: 'You have no station yet.',
  contract_locked: 'Your Trade Dock is below the level that opens contracts.',
  contract_closed: 'This contract week is over: the cycler takes no more deliveries.',
  contract_not_found: 'This contract is not one of the current week.',
  trip_mixed_destination: 'A trip goes to a hub or to the cycler, never both.',
  wallet_not_found: 'Your account has no wallet.',
  // The same confirmation sent again with other limits, after a commit whose answer was lost: the
  // API ran the first one (docs/route.md, section 1.10).
  idempotency_key_reused:
    'This trip was already sent with other limits. Check your trips before you send it again.',
}

/**
 * The message of a failed quote or commit.
 *
 * @param error Anything caught from the request.
 * @returns The text to show.
 */
export function tradeErrorMessage(error: unknown): string {
  const code = apiErrorCodeOf(error)
  return (code === null ? undefined : ERROR_MESSAGES[code]) ?? 'The request failed. Try again.'
}

/** The name of the destination of a delivery trip (ADR-0011). */
export const CYCLER_NAME = 'Aldrin Cycler'

/**
 * The verb of a committed trip line.
 *
 * @param side The side of the line.
 * @returns `Sold`, `Bought` or `Delivered`.
 */
export function tripLineVerb(side: MarketTripLine['side']): string {
  switch (side) {
    case 'sale':
      return 'Sold'
    case 'purchase':
      return 'Bought'
    case 'deliver':
      return 'Delivered'
  }
}

/**
 * Where a trip is at a time, from its fixed times: the phase the API gave may be older than the
 * countdown, and is only used once the trip is completed.
 *
 * @param trip The trip.
 * @param nowMs The time shown.
 * @returns The text of its state.
 */
export function tripCountdownText(trip: MarketTrip, nowMs: number): string {
  if (trip.phase === 'completed') {
    return 'Home'
  }
  if (nowMs < trip.arriveAtMs) {
    return `Outbound, arrives in ${formatDurationMs(trip.arriveAtMs - nowMs)}`
  }
  if (nowMs < trip.returnAtMs) {
    return `Returning, home in ${formatDurationMs(trip.returnAtMs - nowMs)}`
  }
  return 'Docking'
}
