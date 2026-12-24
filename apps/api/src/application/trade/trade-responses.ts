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

export function toFreighterTripResponse(trip: TradeTrip): FreighterTripResponse {
  return isDeliveryTrip(trip) ? toDeliveryTripResponse(trip) : toTradeTripResponse(trip)
}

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

interface QuoteContext {
  readonly hubId: string
  readonly hub: HubState
  readonly commissionRate: number
  readonly legMs: number
}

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
