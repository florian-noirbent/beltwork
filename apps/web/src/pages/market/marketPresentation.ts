import { t } from '@lingui/core/macro'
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
  mars: t`Mars`,
  moon: t`Moon`,
}

export function hubOperatorName(operator: HubOperator): string {
  return HUB_OPERATOR_NAMES[operator]
}

/** Whole sentences, since a name may need an article in one language and not in another. */
export const HUB_OPERATOR_TEXTS: Readonly<Record<HubOperator, string>> = {
  mars: t`Run by Mars`,
  moon: t`Run by the Moon`,
}

export const TRADING_HUB_TEXTS: Readonly<Record<HubOperator, string>> = {
  mars: t`Trading hub run by Mars`,
  moon: t`Trading hub run by the Moon`,
}

/** It never buys the commodity, or its stock is full. */
export function notBoughtMark(commodity: MarketCommodity): string | null {
  if (!commodity.hubBuys) {
    return t`Not bought here`
  }
  return commodity.maxSaleUnits === 0 ? t`Stock full: not buying` : null
}

/** Its stock is empty. */
export function notSoldMark(commodity: MarketCommodity): string | null {
  return commodity.maxPurchaseUnits === 0 ? t`Stock empty: not selling` : null
}

/** With the largest quantity that fits. */
export function quantityLimitMessage(cap: QuantityLimitCode, maxQuantity: number): string {
  switch (cap) {
    case 'hub_stock_limit':
      return maxQuantity > 0
        ? t`The hub can take at most ${formatUnits(maxQuantity)} now.`
        : t`The hub takes none now.`
  }
}

const ERROR_MESSAGES: Partial<Record<ApiErrorCode, string>> = {
  trade_dock_required: t`Your station needs a Trade Dock to trade.`,
  no_free_freighter: t`Every freighter is away. Wait for one to come home.`,
  cargo_capacity_exceeded: t`A leg carries more than the freighter holds.`,
  commodity_not_traded: t`The hub does not trade one of these commodities.`,
  insufficient_inventory: t`Your station does not hold the goods of this trip.`,
  insufficient_funds: t`Your wallet cannot pay for the purchases.`,
  storage_full: t`Your storage cannot hold the goods bought.`,
  zero_proceeds: t`A sale would pay nothing once the commission is taken.`,
  rate_limited: t`Too many market requests. Wait a moment and try again.`,
  hub_not_found: t`This hub is no longer open.`,
  station_not_found: t`You have no station yet.`,
  contract_locked: t`Your Trade Dock is below the level that opens contracts.`,
  contract_closed: t`This contract week is over: the cycler takes no more deliveries.`,
  contract_not_found: t`This contract is not one of the current week.`,
  trip_mixed_destination: t`A trip goes to a hub or to the cycler, never both.`,
  wallet_not_found: t`Your account has no wallet.`,
  // The same confirmation sent again with other limits, after a commit whose answer was lost: the
  // API ran the first one (`docs/route.md`, section 1.10).
  idempotency_key_reused: t`This trip was already sent with other limits. Check your trips before you send it again.`,
}

export function tradeErrorMessage(error: unknown): string {
  const code = apiErrorCodeOf(error)
  return (code === null ? undefined : ERROR_MESSAGES[code]) ?? t`The request failed. Try again.`
}

/** The destination of a delivery trip. */
export const CYCLER_NAME = t`Aldrin Cycler`

export function tripDestinationName(trip: MarketTrip, hubs: readonly MarketHub[]): string {
  switch (trip.destination) {
    case 'cycler':
      return CYCLER_NAME
    case 'station':
      return t`Help crate`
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
      return t`Sold`
    case 'purchase':
      return t`Bought`
    case 'deliver':
      return t`Delivered`
    case 'help':
      return t`Sent`
  }
}

/**
 * From the trip's fixed times: the phase the API gave may be older than the countdown, and is only
 * used once the trip is completed.
 */
export function tripCountdownText(trip: MarketTrip, nowMs: number): string {
  if (trip.phase === 'completed') {
    return t`Home`
  }
  if (nowMs < trip.arriveAtMs) {
    return t`Outbound, arrives in ${formatDurationMs(trip.arriveAtMs - nowMs)}`
  }
  if (nowMs < trip.returnAtMs) {
    return t`Returning, home in ${formatDurationMs(trip.returnAtMs - nowMs)}`
  }
  return t`Docking`
}
