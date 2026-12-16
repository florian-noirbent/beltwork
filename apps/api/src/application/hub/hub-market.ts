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
  priceRange,
  spotPrice,
  tradableQuantities,
  tradeDockLevelStats,
  tradeTripLegMs,
  type TradeDockRules,
} from '@beltwork/domain'
import type { HubMarketWindow, HubPriceHistory } from '../ports/hub-price-history.js'
import type { HubRepository, StoredHubCommodity } from '../ports/hub-repository.js'
import type { TradeTripQueries, TradingStation } from '../ports/trade-trips.js'
import type { Transactions } from '../ports/transactions.js'
import { tradedHubCommodities, type HubConfig, type HubsConfig } from './hub-commodities.js'

/**
 * What `readHubMarket` needs: a transaction runner, the hub repository, the hub history and the
 * read of the reader's station.
 */
export type ReadHubMarketDeps<TTx> = {
  transactions: Transactions<TTx>
  hubRepository: HubRepository<TTx>
  hubPriceHistory: HubPriceHistory<TTx>
  tradeTrips: Pick<TradeTripQueries<TTx>, 'findTradingStation'>
}

/** Who reads the hubs. */
export type ReadHubMarketInput = {
  /** `gameconfig/hubs.json`: the hubs, their names, operators, positions and commodity lists. */
  hubs: HubsConfig
  /** The Trade Dock rules: its building id, its freighter and its stats by level. */
  tradeDock: TradeDockRules
  /** The reader. */
  playerId: string
  /** The time of the read: the market statistics cover the 24 hours before it. */
  now: Date
}

/**
 * The body of `GET /v1/hubs`: every configured hub with its position, its distance and the leg of
 * a trip from the reader's station and, for each commodity it trades (`tradedHubCommodities`), its
 * pricing parameters, the estimates of the stored stock under the parameters last applied and the
 * market statistics of the 24 hours before `now` (`HUB_MARKET_STATS_WINDOW_MS`); and what the
 * reader's Trade Dock gives at its stored level. It reads the station, the commodity rows and then
 * their history in one transaction, without a lock and without a write (ADR-0009, section 3), so it
 * never waits for a trade and the prices it shows bind nobody. The prices stay exact for as long as
 * nobody trades the commodity at that hub: no time enters them. Only the statistics move with time,
 * as trades leave the 24-hour window. Like a quote, it does not settle the station: a Trade Dock
 * whose construction or upgrade finished after the station's last settle counts from that settle on.
 *
 * @param deps Transaction runner, hub repository, hub history and station read.
 * @param input The config, the Trade Dock rules, the reader and the time of the read.
 * @returns The hubs, in the order of the config, and the reader's Trade Dock.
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
  return {
    hubs: input.hubs.hubs.map((hub) =>
      toHubResponse(hub, stored, station, input.tradeDock, toCommodity),
    ),
    trade_dock: toTradeDockResponse(station, input.tradeDock),
  }
}

/**
 * What the reader's Trade Dock gives at its stored level, or `null` when the reader has no station
 * or no built Trade Dock.
 *
 * @param station The reader's station, or `null`.
 * @param rules The Trade Dock rules.
 * @returns The `trade_dock` of `GET /v1/hubs`.
 */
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
  tradeDock: TradeDockRules,
  toCommodity: (commodity: StoredHubCommodity) => HubCommodity,
): Hub {
  return {
    id: hub.id,
    name: hub.name,
    operator: hub.operator,
    x: hub.x,
    y: hub.y,
    distance_units: station === null ? null : distanceUnits(station.position, hub),
    leg_duration_ms:
      station === null ? null : tradeTripLegMs(station.position, hub, tradeDock.freighter),
    commodities: tradedHubCommodities(hub, stored).map(toCommodity),
  }
}

/**
 * The pricing parameters of one commodity, its estimates and its market statistics. A commodity the hub does not buy shows
 * no bid and no lowest bid, and nothing the hub can still buy; its purchase side is priced as usual.
 * The 24-hour change is the spot price now minus the stored price in force at the start of the
 * window.
 *
 * @param commodity The stored commodity.
 * @param window The commodity's opening price and traded units in the 24-hour window.
 * @returns Its entry in `GET /v1/hubs`.
 */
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
