import type { ApiErrorCode, HubOperator } from '@beltwork/contracts'
import { apiErrorCodeOf } from '../../api/errors'
import type {
  MarketCommodity,
  MarketHub,
  MarketTrip,
  MarketTripLine,
} from '../../features/market/marketModels'
import type { QuantityLimitCode } from '../../features/market/tradeErrors'
import { formatDurationMs, formatUnits } from './marketFormat'

const HUB_OPERATOR_NAMES: Readonly<Record<HubOperator, string>> = {
  mars: 'Mars',
  moon: 'Moon',
}

export function hubOperatorName(operator: HubOperator): string {
  return HUB_OPERATOR_NAMES[operator]
}

/** It never buys the commodity, or its stock is full. */
export function notBoughtMark(commodity: MarketCommodity): string | null {
  if (!commodity.hubBuys) {
    return 'Not bought here'
  }
  return commodity.maxSaleUnits === 0 ? 'Stock full: not buying' : null
}

/** Its stock is empty. */
export function notSoldMark(commodity: MarketCommodity): string | null {
  return commodity.maxPurchaseUnits === 0 ? 'Stock empty: not selling' : null
}

/** With the largest quantity that fits. */
export function quantityLimitMessage(cap: QuantityLimitCode, maxQuantity: number): string {
  switch (cap) {
    case 'hub_stock_limit':
      return maxQuantity > 0
        ? `The hub can take at most ${formatUnits(maxQuantity)} now.`
        : 'The hub takes none now.'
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
  // API ran the first one (`docs/route.md`, section 1.10).
  idempotency_key_reused:
    'This trip was already sent with other limits. Check your trips before you send it again.',
}

export function tradeErrorMessage(error: unknown): string {
  const code = apiErrorCodeOf(error)
  return (code === null ? undefined : ERROR_MESSAGES[code]) ?? 'The request failed. Try again.'
}

/** The destination of a delivery trip. */
export const CYCLER_NAME = 'Aldrin Cycler'

export function tripDestinationName(trip: MarketTrip, hubs: readonly MarketHub[]): string {
  switch (trip.destination) {
    case 'cycler':
      return CYCLER_NAME
    case 'station':
      return 'Help crate'
    case 'hub':
      return hubs.find((hub) => hub.id === trip.hubId)?.name ?? trip.hubId
  }
}

/** From 0 at the launch to 1 at the return. */
export function tripProgress(trip: MarketTrip, nowMs: number): number {
  const durationMs = trip.returnAtMs - trip.launchedAtMs
  return durationMs <= 0 ? 1 : Math.min(1, Math.max(0, (nowMs - trip.launchedAtMs) / durationMs))
}

export function tripLineVerb(side: MarketTripLine['side']): string {
  switch (side) {
    case 'sale':
      return 'Sold'
    case 'purchase':
      return 'Bought'
    case 'deliver':
      return 'Delivered'
    case 'help':
      return 'Sent'
  }
}

/**
 * From the trip's fixed times: the phase the API gave may be older than the countdown, and is only
 * used once the trip is completed.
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
