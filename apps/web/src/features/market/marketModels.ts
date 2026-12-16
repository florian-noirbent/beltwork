import type {
  Hub,
  HubCommodity,
  HubTradeDock,
  FreighterTripResponse,
  HubsResponse,
  TradeSideValue,
  TradeTripPhaseValue,
  WalletResponse,
} from '@beltwork/contracts'
import type { HubCommodityParameters } from '@beltwork/domain'

/**
 * The view models of the market page (`/market`) and their mapping from the API bodies of
 * `GET /v1/hubs`, `GET /v1/trade/trips` and `GET /v1/wallet`. Every price is an estimate that
 * binds nobody (ADR-0009, section 3) until a trip commits it.
 */

/** One commodity of a hub, with the pricing parameters the trip builder prices lines with. */
export type MarketCommodity = {
  resourceId: string
  /** False for a good the hub sells and never buys. */
  hubBuys: boolean
  stockUnits: number
  targetStockUnits: number
  maxStockUnits: number
  /** The parameters last applied, in the shape of the domain's hub pricing. */
  parameters: HubCommodityParameters
  spotPriceCredits: number
  /** `null` when the hub does not buy the commodity. */
  bidPriceCredits: number | null
  askPriceCredits: number
  /** The bid at `max_stock`, `null` when the hub does not buy the commodity. */
  lowestBidCredits: number | null
  /** The ask at a stock of zero. */
  highestAskCredits: number
  /** Zero when the stock is full (at or above `maxStockUnits`) or the hub does not buy. */
  maxSaleUnits: number
  /** Zero when the stock is empty. */
  maxPurchaseUnits: number
  spotPriceChange24hCredits: number
  tradedUnits24h: number
}

/** One hub of the market. */
export type MarketHub = {
  id: string
  name: string
  operator: Hub['operator']
  x: number
  y: number
  /** `null` when the player has no station. */
  distanceUnits: number | null
  /** One leg of a trip from the player's station, `null` when the player has no station. */
  legDurationMs: number | null
  commodities: MarketCommodity[]
}

/** What the player's Trade Dock gives at its level. */
export type MarketTradeDock = {
  level: number
  commissionRate: number
  cargoUnits: number
  maxActiveFreighters: number
}

/**
 * One line of a committed trip, at the price the commit fixed: a sale or a purchase at a hub, or a
 * delivery to a contract of the Aldrin Cycler, which pays its reward and no commission.
 */
export type MarketTripLine = {
  resourceId: string
  side: TradeSideValue | 'deliver'
  quantity: number
  totalCredits: number
  commissionCredits: number
}

/**
 * A trip of the player, with its times in epoch milliseconds. A trip to a hub has the hub's id; a
 * delivery trip goes to the Aldrin Cycler and has none.
 */
export type MarketTrip = (
  { destination: 'hub'; hubId: string } | { destination: 'cycler'; hubId: null }
) & {
  id: string
  phase: TradeTripPhaseValue
  launchedAtMs: number
  arriveAtMs: number
  returnAtMs: number
  transitCredits: number
  lines: MarketTripLine[]
}

/** The player's balances. */
export type MarketWallet = {
  balanceCredits: number
  inTransitCredits: number
}

/** What the market feed polls: the hubs, the Trade Dock, the trips and the wallet. */
export type MarketSnapshot = {
  hubs: MarketHub[]
  /** `null` when the player has no built Trade Dock, which a trip needs. */
  tradeDock: MarketTradeDock | null
  /** Active trips and the latest completed ones, newest launch first. */
  trips: MarketTrip[]
  /** `null` when the player has no wallet (a player created before the ledger). */
  wallet: MarketWallet | null
}

/**
 * Maps one commodity of `GET /v1/hubs`.
 *
 * @param commodity The parsed commodity.
 * @returns The view model.
 */
export function toMarketCommodity(commodity: HubCommodity): MarketCommodity {
  return {
    resourceId: commodity.resource_id,
    hubBuys: commodity.hub_buys,
    stockUnits: commodity.stock_units,
    targetStockUnits: commodity.target_stock_units,
    maxStockUnits: commodity.max_stock_units,
    parameters: {
      targetStock: commodity.target_stock_units,
      maxStock: commodity.max_stock_units,
      basePrice: commodity.base_price_credits,
      elasticity: commodity.elasticity,
      spread: commodity.spread,
      hubBuys: commodity.hub_buys,
    },
    spotPriceCredits: commodity.spot_price_credits,
    bidPriceCredits: commodity.bid_price_credits,
    askPriceCredits: commodity.ask_price_credits,
    lowestBidCredits: commodity.price_range.lowest_bid_credits,
    highestAskCredits: commodity.price_range.highest_ask_credits,
    maxSaleUnits: commodity.max_sale_units,
    maxPurchaseUnits: commodity.max_purchase_units,
    spotPriceChange24hCredits: commodity.spot_price_change_24h_credits,
    tradedUnits24h: commodity.traded_units_24h,
  }
}

/**
 * Maps one hub of `GET /v1/hubs`.
 *
 * @param hub The parsed hub.
 * @returns The view model.
 */
export function toMarketHub(hub: Hub): MarketHub {
  return {
    id: hub.id,
    name: hub.name,
    operator: hub.operator,
    x: hub.x,
    y: hub.y,
    distanceUnits: hub.distance_units,
    legDurationMs: hub.leg_duration_ms,
    commodities: hub.commodities.map(toMarketCommodity),
  }
}

/**
 * Maps the Trade Dock of `GET /v1/hubs`.
 *
 * @param tradeDock The parsed Trade Dock, or `null`.
 * @returns The view model, or `null`.
 */
export function toMarketTradeDock(tradeDock: HubTradeDock | null): MarketTradeDock | null {
  return tradeDock === null
    ? null
    : {
        level: tradeDock.level,
        commissionRate: tradeDock.commission_rate,
        cargoUnits: tradeDock.cargo_units,
        maxActiveFreighters: tradeDock.max_active_freighters,
      }
}

/**
 * Maps the hubs and the Trade Dock of `GET /v1/hubs`.
 *
 * @param response The parsed body.
 * @returns The hubs and the Trade Dock.
 */
export function toMarketHubs(response: HubsResponse): Pick<MarketSnapshot, 'hubs' | 'tradeDock'> {
  return {
    hubs: response.hubs.map(toMarketHub),
    tradeDock: toMarketTradeDock(response.trade_dock),
  }
}

/**
 * Maps one trip of `GET /v1/trade/trips` or of a commit, to a hub or to the Aldrin Cycler.
 *
 * @param trip The parsed trip.
 * @returns The view model.
 */
export function toMarketTrip(trip: FreighterTripResponse): MarketTrip {
  const times = {
    id: trip.id,
    phase: trip.phase,
    launchedAtMs: Date.parse(trip.launched_at),
    arriveAtMs: Date.parse(trip.arrive_at),
    returnAtMs: Date.parse(trip.return_at),
    transitCredits: trip.transit_credits,
  }
  if (trip.destination === 'cycler') {
    return {
      ...times,
      destination: 'cycler',
      hubId: null,
      lines: trip.lines.map((line) => ({
        resourceId: line.resource_id,
        side: line.side,
        quantity: line.quantity,
        totalCredits: line.total_credits,
        commissionCredits: 0,
      })),
    }
  }
  return {
    ...times,
    destination: 'hub',
    hubId: trip.hub_id,
    lines: trip.lines.map((line) => ({
      resourceId: line.resource_id,
      side: line.side,
      quantity: line.quantity,
      totalCredits: line.total_credits,
      commissionCredits: line.commission_credits,
    })),
  }
}

/**
 * Maps `GET /v1/wallet`.
 *
 * @param wallet The parsed body.
 * @returns The view model.
 */
export function toMarketWallet(wallet: WalletResponse): MarketWallet {
  return { balanceCredits: wallet.balance_credits, inTransitCredits: wallet.in_transit_credits }
}
