import { gameText } from '../../i18n/gameText'
import type {
  Hub,
  HubCommodity,
  HubTradeDock,
  FreighterTripResponse,
  HubsResponse,
  TradeSideValue,
  TradeTripPhaseValue,
} from '@beltwork/contracts'
import type { HubCommodityParameters } from '@beltwork/domain'

/**
 * The view models of the market page. Every price is an estimate that binds nobody until a trip
 * commits it (ADR-0009, section 3).
 */

export type MarketCommodity = {
  resourceId: string
  /** False for a good the hub sells and never buys. */
  hubBuys: boolean
  stockUnits: number
  targetStockUnits: number
  maxStockUnits: number
  parameters: HubCommodityParameters
  spotPriceCredits: number
  /** `null` when the hub does not buy the commodity. */
  bidPriceCredits: number | null
  askPriceCredits: number
  /** The bid at `max_stock`. `null` when the hub does not buy the commodity. */
  lowestBidCredits: number | null
  /** The ask at a stock of zero. */
  highestAskCredits: number
  /** Zero when the stock is full or the hub does not buy. */
  maxSaleUnits: number
  /** Zero when the stock is empty. */
  maxPurchaseUnits: number
  spotPriceChange24hCredits: number
  tradedUnits24h: number
}

export type MarketHub = {
  id: string
  name: string
  operator: Hub['operator']
  x: number
  y: number
  /** `null` when the player has no station. */
  distanceUnits: number | null
  /** One leg of a trip from the player's station. `null` when the player has no station. */
  legDurationMs: number | null
  commodities: MarketCommodity[]
}

export type MarketTradeDock = {
  level: number
  commissionRate: number
  cargoUnits: number
  maxActiveFreighters: number
}

/**
 * At the price the commit fixed. A delivery pays its reward and no commission, and a help crate
 * pays nothing.
 */
export type MarketTripLine = {
  resourceId: string
  side: TradeSideValue | 'deliver' | 'help'
  quantity: number
  totalCredits: number
  commissionCredits: number
}

/**
 * Times are epoch milliseconds. Only a hub trip has a hub. The others fly to a point that the commit
 * fixed: where the freighter meets the cycler, or where the station was that gets the help crate.
 */
export type MarketTrip = (
  | { destination: 'hub'; hubId: string }
  | { destination: 'cycler' | 'station'; hubId: null; meetingPoint: { x: number; y: number } }
) & {
  id: string
  phase: TradeTripPhaseValue
  launchedAtMs: number
  arriveAtMs: number
  returnAtMs: number
  transitCredits: number
  lines: MarketTripLine[]
}

/** A freighter that came home longer ago did not bring what the player gains now. */
const RETURNED_MS = 30_000

export function hasFreighterReturned(trips: readonly MarketTrip[], nowMs: number): boolean {
  return trips.some(({ returnAtMs }) => returnAtMs <= nowMs && nowMs - returnAtMs < RETURNED_MS)
}

export type MarketSnapshot = {
  hubs: MarketHub[]
  /** `null` without a built Trade Dock, which a trip needs. */
  tradeDock: MarketTradeDock | null
  /** Active trips and the latest completed ones, newest launch first. `null` while they load. */
  trips: MarketTrip[] | null
}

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

export function toMarketHub(hub: Hub): MarketHub {
  return {
    id: hub.id,
    name: gameText(hub.name),
    operator: hub.operator,
    x: hub.x,
    y: hub.y,
    distanceUnits: hub.distance_units,
    legDurationMs: hub.leg_duration_ms,
    commodities: hub.commodities.map(toMarketCommodity),
  }
}

function toMarketTradeDock(tradeDock: HubTradeDock | null): MarketTradeDock | null {
  return tradeDock === null
    ? null
    : {
        level: tradeDock.level,
        commissionRate: tradeDock.commission_rate,
        cargoUnits: tradeDock.cargo_units,
        maxActiveFreighters: tradeDock.max_active_freighters,
      }
}

export function toMarketHubs(response: HubsResponse): Pick<MarketSnapshot, 'hubs' | 'tradeDock'> {
  return {
    hubs: response.hubs.map(toMarketHub),
    tradeDock: toMarketTradeDock(response.trade_dock),
  }
}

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
      meetingPoint: { x: trip.meeting_point.x, y: trip.meeting_point.y },
      lines: trip.lines.map((line) => ({
        resourceId: line.resource_id,
        side: line.side,
        quantity: line.quantity,
        totalCredits: line.total_credits,
        commissionCredits: 0,
      })),
    }
  }
  if (trip.destination === 'station') {
    return {
      ...times,
      destination: 'station',
      hubId: null,
      meetingPoint: { x: trip.meeting_point.x, y: trip.meeting_point.y },
      lines: trip.lines.map((line) => ({
        resourceId: line.resource_id,
        side: line.side,
        quantity: line.quantity,
        totalCredits: 0,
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
