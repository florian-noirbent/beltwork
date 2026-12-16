import type {
  DeliveryTripResponse,
  FreighterTripResponse,
  TradeQuoteResponse,
  TradeTripResponse,
} from '@beltwork/contracts'
import {
  isDeliveryTrip,
  tradableQuantities,
  tradeTripTransitCredits,
  type DeliveryTrip,
  type HubState,
  type HubTradeTrip,
  type TradeTrip,
  type TripQuote,
} from '@beltwork/domain'

/**
 * Any trip of the station's freighters as the trade routes send it, by its destination.
 *
 * @param trip A trip of the station, to a hub or to the cycler.
 * @returns The trip of `POST /v1/trade/trips` and `GET /v1/trade/trips`.
 */
export function toFreighterTripResponse(trip: TradeTrip): FreighterTripResponse {
  return isDeliveryTrip(trip) ? toDeliveryTripResponse(trip) : toTradeTripResponse(trip)
}

/**
 * A trip to a hub as the trade routes send it: its times as ISO instants, its lines with the
 * prices the commit fixed, and what it leaves in transit until its arrival.
 *
 * @param trip A trip of the station to a hub.
 * @returns The trip.
 */
export function toTradeTripResponse(trip: HubTradeTrip): TradeTripResponse {
  return {
    id: trip.id,
    destination: 'hub',
    hub_id: trip.hubId,
    phase: trip.phase,
    launched_at: new Date(trip.launchedAt).toISOString(),
    arrive_at: new Date(trip.arriveAt).toISOString(),
    return_at: new Date(trip.returnAt).toISOString(),
    transit_credits: tradeTripTransitCredits(trip.lines),
    lines: trip.lines.map((line) => ({
      resource_id: line.resourceId,
      side: line.side,
      quantity: line.quantity,
      total_credits: line.totalCredits,
      commission_credits: line.commissionCredits,
    })),
  }
}

/**
 * A delivery trip to the cycler as the trade routes send it: its times as ISO instants, the
 * meeting point, its lines with the rewards the commit fixed, and the reward it leaves in transit
 * until it meets the cycler.
 *
 * @param trip A delivery trip of the station.
 * @returns The trip.
 */
export function toDeliveryTripResponse(trip: DeliveryTrip): DeliveryTripResponse {
  return {
    id: trip.id,
    destination: 'cycler',
    contract_week_id: trip.contractWeekId,
    phase: trip.phase,
    launched_at: new Date(trip.launchedAt).toISOString(),
    arrive_at: new Date(trip.arriveAt).toISOString(),
    return_at: new Date(trip.returnAt).toISOString(),
    meeting_point: { x: trip.meetingPoint.x, y: trip.meetingPoint.y },
    transit_credits: tradeTripTransitCredits(trip.lines),
    lines: trip.lines.map((line) => ({
      side: 'deliver',
      contract_id: line.contractId,
      resource_id: line.resourceId,
      quantity: line.quantity,
      total_credits: line.totalCredits,
    })),
  }
}

/** What a quote response is built from, beside the quote itself. */
export interface QuoteContext {
  readonly hubId: string
  /** The hub's commodities and stocks the quote was priced on. */
  readonly hub: HubState
  /** The commission rate of a sale that the quote applied. */
  readonly commissionRate: number
  /** One leg of a trip from the station to the hub, in milliseconds. */
  readonly legMs: number
}

/**
 * The body of `POST /v1/hubs/:hubId/quotes`: every priced line with its average unit price and
 * the largest quantity of its side that the hub can still take (`tradableQuantities` on the stock
 * the quote read), and the totals.
 *
 * @param quote The quote of `quoteTrip`.
 * @param context The hub, the rate and the leg of the quote.
 * @returns The response body.
 */
export function toTradeQuoteResponse(quote: TripQuote, context: QuoteContext): TradeQuoteResponse {
  return {
    hub_id: context.hubId,
    commission_rate: context.commissionRate,
    leg_duration_ms: context.legMs,
    lines: quote.lines.map((line) => {
      const commodity = context.hub.get(line.resourceId)
      const tradable = commodity && tradableQuantities(commodity.parameters, commodity.stock)
      return {
        resource_id: line.resourceId,
        side: line.side,
        quantity: line.quantity,
        total_credits: line.totalCredits,
        average_unit_price_credits: line.totalCredits / line.quantity,
        commission_credits: line.commissionCredits,
        max_quantity:
          tradable === undefined
            ? 0
            : line.side === 'sale'
              ? tradable.maxSale
              : tradable.maxPurchase,
        stock_after_units: line.stockAfter,
        spot_price_after_credits: line.spotPriceAfter,
      }
    }),
    gross_proceeds_credits: quote.grossProceedsCredits,
    commission_credits: quote.commissionCredits,
    net_proceeds_credits: quote.netProceedsCredits,
    purchase_cost_credits: quote.purchaseCostCredits,
  }
}
