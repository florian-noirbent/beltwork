import {
  HUB_MARKET_STATS_WINDOW_MS,
  type Hub,
  type HubCommodity,
  type HubsResponse,
  type HubTradeDock,
} from '@beltwork/contracts'
import {
  askPrice,
  bidPrice,
  distanceUnits,
  hubBuysCommodity,
  launchedCraft,
  priceRange,
  spotPrice,
  tradableQuantities,
  tradeDockLevelStats,
  tradeTripLegMs,
  type Freighter,
  type TradeDockRules,
  type VipRules,
} from '@beltwork/domain'
import type { HubMarketWindow, HubPriceHistory } from '../ports/hub-price-history.js'
import type { HubRepository, StoredHubCommodity } from '../ports/hub-repository.js'
import type { TradeTripQueries, TradingStation } from '../ports/trade-trips.js'
import type { Transactions } from '../ports/transactions.js'
import { tradedHubCommodities, type HubConfig, type HubsConfig } from './hub-commodities.js'

type ReadHubMarketDeps<TTx> = {
  transactions: Transactions<TTx>
  hubRepository: HubRepository<TTx>
  hubPriceHistory: HubPriceHistory<TTx>
  tradeTrips: Pick<TradeTripQueries<TTx>, 'findTradingStation'>
}

type ReadHubMarketInput = {
  hubs: HubsConfig
  tradeDock: TradeDockRules
  vip: VipRules
  playerId: string
  /** The market statistics cover the 24 hours before it. */
  now: Date
}

/**
 * Reads without a lock, so it never waits for a trade and its prices bind nobody (ADR-0009, section
 * 3). It does not settle the station: a Trade Dock level counts from the last settle on.
 */
export async function readHubMarket<TTx>(
  deps: ReadHubMarketDeps<TTx>,
  input: ReadHubMarketInput,
): Promise<HubsResponse> {
  const windowStart = new Date(input.now.getTime() - HUB_MARKET_STATS_WINDOW_MS)
  const { station, stored, windows } = await deps.transactions.run(async (tx) => {
    const tradingStation = await deps.tradeTrips.findTradingStation(
      tx,
      input.playerId,
      input.tradeDock.buildingType,
      input.now.getTime(),
    )
    // The commodities first: rows are never deleted, so the windows read after them cover them all.
    const commodities = await deps.hubRepository.listCommodities(tx, null)
    const marketWindows = await deps.hubPriceHistory.readMarketWindows(tx, windowStart, input.now)
    return { station: tradingStation, stored: commodities, windows: marketWindows }
  })
  const windowOf = new Map(windows.map((window) => [commodityKey(window), window]))
  const toCommodity = (commodity: StoredHubCommodity): HubCommodity => {
    const window = windowOf.get(commodityKey(commodity))
    if (window === undefined) {
      throw new Error(`no market window for ${commodity.hubId}/${commodity.resourceId}`)
    }
    return toHubCommodityResponse(commodity, window)
  }
  const freighter =
    station === null
      ? input.tradeDock.freighter
      : launchedCraft(input.tradeDock.freighter, station, input.now.getTime(), input.vip)
  return {
    hubs: input.hubs.hubs.map((hub) => toHubResponse(hub, stored, station, freighter, toCommodity)),
    trade_dock: toTradeDockResponse(station, input.tradeDock),
  }
}

export function toTradeDockResponse(
  station: TradingStation | null,
  rules: TradeDockRules,
): HubTradeDock | null {
  if (station === null || station.tradeDockLevel === 0) {
    return null
  }
  const stats = tradeDockLevelStats(rules, station.tradeDockLevel)
  return {
    level: station.tradeDockLevel,
    commission_rate: stats.commissionRate,
    cargo_units: stats.freighter.cargoUnits,
    max_active_freighters: stats.maxActiveFreighters,
  }
}

function commodityKey(commodity: { readonly hubId: string; readonly resourceId: string }): string {
  return JSON.stringify([commodity.hubId, commodity.resourceId])
}

function toHubResponse(
  hub: HubConfig,
  stored: readonly StoredHubCommodity[],
  station: TradingStation | null,
  freighter: Freighter,
  toCommodity: (commodity: StoredHubCommodity) => HubCommodity,
): Hub {
  return {
    id: hub.id,
    name: hub.name,
    operator: hub.operator,
    x: hub.x,
    y: hub.y,
    distance_units: station === null ? null : distanceUnits(station.position, hub),
    leg_duration_ms: station === null ? null : tradeTripLegMs(station.position, hub, freighter),
    commodities: tradedHubCommodities(hub, stored).map(toCommodity),
  }
}

/** A commodity the hub does not buy shows no bid. */
export function toHubCommodityResponse(
  commodity: StoredHubCommodity,
  window: Pick<HubMarketWindow, 'openingSpotPrice' | 'tradedUnits'>,
): HubCommodity {
  const { parameters, stock } = commodity
  const buys = hubBuysCommodity(parameters)
  const range = priceRange(parameters)
  const tradable = tradableQuantities(parameters, stock)
  const spot = spotPrice(parameters, stock)
  return {
    resource_id: commodity.resourceId,
    hub_buys: buys,
    stock_units: stock,
    target_stock_units: parameters.targetStock,
    max_stock_units: parameters.maxStock,
    base_price_credits: parameters.basePrice,
    elasticity: parameters.elasticity,
    spread: parameters.spread,
    spot_price_credits: spot,
    bid_price_credits: buys ? bidPrice(parameters, stock) : null,
    ask_price_credits: askPrice(parameters, stock),
    price_range: {
      lowest_bid_credits: buys ? range.lowestBid : null,
      highest_ask_credits: range.highestAsk,
    },
    max_sale_units: tradable.maxSale,
    max_purchase_units: tradable.maxPurchase,
    spot_price_24h_ago_credits: window.openingSpotPrice,
    spot_price_change_24h_credits: spot - window.openingSpotPrice,
    traded_units_24h: window.tradedUnits,
  }
}
