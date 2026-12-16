import {
  hubCommoditySchema,
  hubPriceHistoryResponseSchema,
  hubSchema,
  hubsResponseSchema,
  tradeQuoteResponseSchema,
  deliveryTripSchema,
  tradeTripSchema,
  type HubCommodity,
} from '@beltwork/contracts'
import { askPrice, bidPrice, priceRange, spotPrice, tradableQuantities } from '@beltwork/domain'
import { fixtureBuilder, fixtureId } from './apiResponses'

/**
 * API response fixtures of the market page (`GET /v1/hubs`, the price history, quotes and trips),
 * built from the schemas of `@beltwork/contracts` like those of `apiResponses.ts`.
 */

/** The pricing parameters of the default commodity: a base price of 100 at a stock of 1,000. */
const WATER_PARAMETERS = {
  targetStock: 1_000,
  maxStock: 2_000,
  basePrice: 100,
  elasticity: 1,
  spread: 0.1,
}

/**
 * A commodity priced with the domain from its parameters and stock, as the API prices it.
 *
 * @param resourceId The commodity.
 * @param stock The hub's stock.
 * @param overrides Fields to replace, such as `hub_buys`.
 * @returns The parsed commodity.
 */
export function buildPricedHubCommodity(
  resourceId: string,
  stock: number,
  overrides: Partial<HubCommodity> = {},
): HubCommodity {
  const hubBuys = overrides.hub_buys ?? true
  const parameters = { ...WATER_PARAMETERS, hubBuys }
  const range = priceRange(parameters)
  const tradable = tradableQuantities(parameters, stock)
  const spot = spotPrice(parameters, stock)
  return hubCommoditySchema.parse({
    resource_id: resourceId,
    hub_buys: hubBuys,
    stock_units: stock,
    target_stock_units: parameters.targetStock,
    max_stock_units: parameters.maxStock,
    base_price_credits: parameters.basePrice,
    elasticity: parameters.elasticity,
    spread: parameters.spread,
    spot_price_credits: spot,
    bid_price_credits: hubBuys ? bidPrice(parameters, stock) : null,
    ask_price_credits: askPrice(parameters, stock),
    price_range: {
      lowest_bid_credits: hubBuys ? range.lowestBid : null,
      highest_ask_credits: range.highestAsk,
    },
    max_sale_units: tradable.maxSale,
    max_purchase_units: tradable.maxPurchase,
    spot_price_24h_ago_credits: 100,
    spot_price_change_24h_credits: spot - 100,
    traded_units_24h: 0,
    ...overrides,
  })
}

/** A hub 1,500 units away, a leg of 5 minutes, trading water and metals at target stock. */
export const buildHub = fixtureBuilder(hubSchema, {
  id: 'ares_depot',
  name: 'Ares Freight Depot',
  operator: 'mars',
  x: 1500,
  y: 0,
  distance_units: 1500,
  leg_duration_ms: 300_000,
  commodities: [buildPricedHubCommodity('water', 1_000), buildPricedHubCommodity('metals', 1_000)],
})

/** Two hubs and a Trade Dock of level 1: a commission of 5 percent, 500 units, one freighter. */
export const buildHubsResponse = fixtureBuilder(hubsResponseSchema, {
  hubs: [
    buildHub(),
    buildHub({
      id: 'tranquility_relay',
      name: 'Tranquility Relay',
      operator: 'moon',
      distance_units: 3000,
      leg_duration_ms: 600_000,
      commodities: [buildPricedHubCommodity('water', 500)],
    }),
  ],
  trade_dock: { level: 1, commission_rate: 0.05, cargo_units: 500, max_active_freighters: 1 },
})

/** A quote of one sale of 10 water at the Ares depot. */
export const buildTradeQuoteResponse = fixtureBuilder(tradeQuoteResponseSchema, {
  hub_id: 'ares_depot',
  commission_rate: 0.05,
  leg_duration_ms: 300_000,
  lines: [
    {
      resource_id: 'water',
      side: 'sale',
      quantity: 10,
      total_credits: 945,
      average_unit_price_credits: 94.5,
      commission_credits: 48,
      max_quantity: 1_000,
      stock_after_units: 1_010,
      spot_price_after_credits: 99,
    },
  ],
  gross_proceeds_credits: 945,
  commission_credits: 48,
  net_proceeds_credits: 897,
  purchase_cost_credits: 0,
})

/** An outbound trip to the Ares depot that sold 10 water. */
export const buildTradeTrip = fixtureBuilder(tradeTripSchema, {
  id: fixtureId(701),
  destination: 'hub',
  hub_id: 'ares_depot',
  phase: 'outbound',
  launched_at: '2026-12-16T12:00:00.000Z',
  arrive_at: '2026-12-16T12:05:00.000Z',
  return_at: '2026-12-16T12:10:00.000Z',
  transit_credits: 897,
  lines: [
    {
      resource_id: 'water',
      side: 'sale',
      quantity: 10,
      total_credits: 945,
      commission_credits: 48,
    },
  ],
})

/** An outbound delivery trip to the Aldrin Cycler with 10 station parts for a Mars contract. */
export const buildDeliveryTrip = fixtureBuilder(deliveryTripSchema, {
  id: fixtureId(702),
  destination: 'cycler',
  contract_week_id: fixtureId(801),
  phase: 'outbound',
  launched_at: '2026-12-16T12:00:00.000Z',
  arrive_at: '2026-12-16T14:00:00.000Z',
  return_at: '2026-12-16T16:00:00.000Z',
  meeting_point: { x: 5_000, y: 4_500 },
  transit_credits: 30_000,
  lines: [
    {
      side: 'deliver',
      contract_id: fixtureId(802),
      resource_id: 'station_parts',
      quantity: 10,
      total_credits: 30_000,
    },
  ],
})

/** A 24-hour history of water at the Ares depot: one sale between the two boundaries. */
export const buildPriceHistoryResponse = fixtureBuilder(hubPriceHistoryResponseSchema, {
  hub_id: 'ares_depot',
  resource_id: 'water',
  range: '24h',
  from: '2026-12-15T12:00:00.000Z',
  to: '2026-12-16T12:00:00.000Z',
  bucket_ms: 3_600_000,
  points: [
    { at: '2026-12-15T12:00:00.000Z', spot_price_credits: 100, source: 'boundary' },
    { at: '2026-12-16T00:00:00.000Z', spot_price_credits: 90, source: 'sale' },
    { at: '2026-12-16T12:00:00.000Z', spot_price_credits: 90, source: 'boundary' },
  ],
})
