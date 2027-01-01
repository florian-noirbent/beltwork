import { quoteDeliveryTrip, type DeliveryTripQuote } from '@beltwork/domain'
import {
  deliveryWeekOf,
  type ContractStationView,
  type ContractView,
  type ContractWeekView,
} from './contractModels'

/**
 * The live estimate of a delivery trip, computed with the function the routes call on the progress
 * of the last `GET /v1/contracts`. Only the progress of other players and the clock can change the
 * answer of the route.
 */

type DeliveryEstimate =
  | { readonly kind: 'empty' }
  | { readonly kind: 'priced'; readonly quote: DeliveryTripQuote }
  /** More than the contract can take. */
  | { readonly kind: 'demand_limit'; readonly maxQuantity: number }
  /** A freighter that leaves now meets the cycler after it has left the map. */
  | { readonly kind: 'out_of_reach'; readonly lastDeliveryAtMs: number | null }
  | { readonly kind: 'closed' }

export function estimateDelivery(
  week: ContractWeekView,
  contract: ContractView,
  station: ContractStationView,
  quantity: number,
  nowMs: number,
): DeliveryEstimate {
  if (!Number.isSafeInteger(quantity) || quantity < 1) {
    return { kind: 'empty' }
  }
  if (!week.current) {
    return { kind: 'closed' }
  }
  const result = quoteDeliveryTrip(
    deliveryWeekOf(week),
    new Map([
      [
        contract.id,
        {
          id: contract.id,
          resourceId: contract.resourceId,
          rewardPerUnit: contract.rewardPerUnitCredits,
          demandUnits: contract.demandUnits,
          committedUnits: contract.committedUnits,
        },
      ],
    ]),
    [{ side: 'deliver', contractId: contract.id, quantity }],
    station.position,
    { speedUnitsPerMin: station.freighterSpeedUnitsPerMin },
    Math.floor(nowMs),
  )
  if (result.ok) {
    return { kind: 'priced', quote: result.quote }
  }
  switch (result.refusal.code) {
    case 'contract_demand_limit':
      return { kind: 'demand_limit', maxQuantity: result.refusal.lines[0]?.maxQuantity ?? 0 }
    case 'cycler_out_of_reach':
      return { kind: 'out_of_reach', lastDeliveryAtMs: result.refusal.lastDeliveryAt }
    case 'contract_closed':
    case 'contract_not_found':
      return { kind: 'closed' }
    case 'trip_mixed_destination':
      // The only line is a delivery line.
      throw new Error('unexpected refusal of a delivery estimate: trip_mixed_destination')
  }
}
