import type { Hub, HubCommodity, HubsResponse } from '@beltwork/contracts'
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
import type { HubRepository, StoredHubCommodity } from '../ports/hub-repository.js'
import type { Transactions } from '../ports/transactions.js'
import { tradedHubCommodities, type HubConfig, type HubsConfig } from './hub-commodities.js'

/** What `readHubMarket` needs: a transaction runner and the hub repository. */
export type ReadHubMarketDeps<TTx> = {
  transactions: Transactions<TTx>
  hubRepository: HubRepository<TTx>
}

/** Who reads the hubs. */
export type ReadHubMarketInput = {
  /** `gameconfig/hubs.json`: the hubs, their names, operators, positions and commodity lists. */
  hubs: HubsConfig
  /** Position of the reader's station, or `null` when the reader has none. */
  stationPosition: Point | null
}

/**
 * The body of `GET /v1/hubs`: every configured hub with its position, its distance from the
 * reader's station and, for each commodity it trades (`tradedHubCommodities`), the estimates of the
 * stored stock under the parameters last applied. It reads the commodity rows in one statement,
 * without a lock and without a write (ADR-0009, section 3), so it never waits for a trade and the
 * prices it shows bind nobody. They stay exact for as long as nobody trades the commodity at that
 * hub: no time enters them.
 *
 * @param deps Transaction runner and hub repository.
 * @param input The config and the reader's station position.
 * @returns The hubs, in the order of the config.
 */
export async function readHubMarket<TTx>(
  deps: ReadHubMarketDeps<TTx>,
  input: ReadHubMarketInput,
): Promise<HubsResponse> {
  const stored = await deps.transactions.run((tx) => deps.hubRepository.listCommodities(tx, null))
  return {
    hubs: input.hubs.hubs.map((hub) => toHubResponse(hub, stored, input.stationPosition)),
  }
}

function toHubResponse(
  hub: HubConfig,
  stored: readonly StoredHubCommodity[],
  stationPosition: Point | null,
): Hub {
  return {
    id: hub.id,
    name: hub.name,
    operator: hub.operator,
    x: hub.x,
    y: hub.y,
    distance_units: stationPosition === null ? null : distanceUnits(stationPosition, hub),
    commodities: tradedHubCommodities(hub, stored).map(toHubCommodityResponse),
  }
}

/**
 * The estimates of one commodity. A commodity the hub does not buy shows no bid and no lowest bid,
 * and nothing the hub can still buy; its purchase side is priced as usual.
 *
 * @param commodity The stored commodity.
 * @returns Its entry in `GET /v1/hubs`.
 */
export function toHubCommodityResponse(commodity: StoredHubCommodity): HubCommodity {
  const { parameters, stock } = commodity
  const buys = hubBuysCommodity(parameters)
  const range = priceRange(parameters)
  const tradable = tradableQuantities(parameters, stock)
  return {
    resource_id: commodity.resourceId,
    hub_buys: buys,
    stock_units: stock,
    target_stock_units: parameters.targetStock,
    max_stock_units: parameters.maxStock,
    spot_price_credits: spotPrice(parameters, stock),
    bid_price_credits: buys ? bidPrice(parameters, stock) : null,
    ask_price_credits: askPrice(parameters, stock),
    price_range: {
      lowest_bid_credits: buys ? range.lowestBid : null,
      highest_ask_credits: range.highestAsk,
    },
    max_sale_units: tradable.maxSale,
    max_purchase_units: tradable.maxPurchase,
  }
}
