import {
  HUB_MARKET_STATS_WINDOW_MS,
  type Hub,
  type HubCommodity,
  type HubsResponse,
} from '@beltwork/contracts'
import {
  askPrice,
  bidPrice,
  distanceUnits,
  hubBuysCommodity,
  priceRange,
  spotPrice,
  tradableQuantities,
  type Point,
} from '@beltwork/domain'
import type { HubMarketWindow, HubPriceHistory } from '../ports/hub-price-history.js'
import type { HubRepository, StoredHubCommodity } from '../ports/hub-repository.js'
import type { Transactions } from '../ports/transactions.js'
import { tradedHubCommodities, type HubConfig, type HubsConfig } from './hub-commodities.js'

/** What `readHubMarket` needs: a transaction runner, the hub repository and the hub history. */
export type ReadHubMarketDeps<TTx> = {
  transactions: Transactions<TTx>
  hubRepository: HubRepository<TTx>
  hubPriceHistory: HubPriceHistory<TTx>
}

/** Who reads the hubs. */
export type ReadHubMarketInput = {
  /** `gameconfig/hubs.json`: the hubs, their names, operators, positions and commodity lists. */
  hubs: HubsConfig
  /** Position of the reader's station, or `null` when the reader has none. */
  stationPosition: Point | null
  /** The time of the read: the market statistics cover the 24 hours before it. */
  now: Date
}

/**
 * The body of `GET /v1/hubs`: every configured hub with its position, its distance from the
 * reader's station and, for each commodity it trades (`tradedHubCommodities`), the estimates of the
 * stored stock under the parameters last applied and the market statistics of the 24 hours before
 * `now` (`HUB_MARKET_STATS_WINDOW_MS`). It reads the commodity rows and then their history in one
 * transaction, without a lock and without a write (ADR-0009, section 3), so it never waits for a
 * trade and the prices it shows bind nobody. The prices stay exact for as long as nobody trades the
 * commodity at that hub: no time enters them. Only the statistics move with time, as trades leave
 * the 24-hour window.
 *
 * @param deps Transaction runner and hub repository.
 * @param input The config and the reader's station position.
 * @returns The hubs, in the order of the config.
 */
export async function readHubMarket<TTx>(
  deps: ReadHubMarketDeps<TTx>,
  input: ReadHubMarketInput,
): Promise<HubsResponse> {
  const windowStart = new Date(input.now.getTime() - HUB_MARKET_STATS_WINDOW_MS)
  const { stored, windows } = await deps.transactions.run(async (tx) => {
    // The commodities first: rows are never deleted, so the windows read after them cover them all.
    const commodities = await deps.hubRepository.listCommodities(tx, null)
    const marketWindows = await deps.hubPriceHistory.readMarketWindows(tx, windowStart, input.now)
    return { stored: commodities, windows: marketWindows }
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
      toHubResponse(hub, stored, input.stationPosition, toCommodity),
    ),
  }
}

function commodityKey(commodity: { readonly hubId: string; readonly resourceId: string }): string {
  return JSON.stringify([commodity.hubId, commodity.resourceId])
}

function toHubResponse(
  hub: HubConfig,
  stored: readonly StoredHubCommodity[],
  stationPosition: Point | null,
  toCommodity: (commodity: StoredHubCommodity) => HubCommodity,
): Hub {
  return {
    id: hub.id,
    name: hub.name,
    operator: hub.operator,
    x: hub.x,
    y: hub.y,
    distance_units: stationPosition === null ? null : distanceUnits(stationPosition, hub),
    commodities: tradedHubCommodities(hub, stored).map(toCommodity),
  }
}

/**
 * The estimates of one commodity and its market statistics. A commodity the hub does not buy shows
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
