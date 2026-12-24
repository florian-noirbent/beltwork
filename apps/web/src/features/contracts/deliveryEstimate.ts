import { quoteDeliveryTrip, type ContractState, type DeliveryTripQuote } from '@beltwork/domain'
import type { DeliveryLine } from './api'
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
  /** The largest quantity that fits, by contract id. */
  | { readonly kind: 'demand_limit'; readonly maxQuantities: ReadonlyMap<string, number> }
  /** A freighter that leaves now meets the cycler after it has left the map. */
  | { readonly kind: 'out_of_reach'; readonly lastDeliveryAtMs: number | null }
  | { readonly kind: 'closed' }
  /** A trip cannot carry one resource twice. */
  | { readonly kind: 'same_resource'; readonly resourceId: string }

export function filledDeliveryLines(lines: readonly DeliveryLine[]): DeliveryLine[] {
  return lines
    .filter((line) => Number.isSafeInteger(line.quantity) && line.quantity >= 1)
    .map(({ contractId, quantity }) => ({ contractId, quantity }))
}

/** One leg carries them all, out to the cycler. The freighter comes back empty. */
export function deliveryCargoUnits(lines: readonly DeliveryLine[]): number {
  return filledDeliveryLines(lines).reduce((sum, line) => sum + line.quantity, 0)
}

export function estimateDelivery(
  week: ContractWeekView,
  contracts: readonly ContractView[],
  station: ContractStationView,
  lines: readonly DeliveryLine[],
  nowMs: number,
): DeliveryEstimate {
  const filled = filledDeliveryLines(lines)
  if (filled.length === 0) {
    return { kind: 'empty' }
  }
  if (!week.current) {
    return { kind: 'closed' }
  }
  const byId = new Map(contracts.map((contract) => [contract.id, contract]))
  const seenResources = new Set<string>()
  for (const line of filled) {
    const resourceId = byId.get(line.contractId)?.resourceId
    if (resourceId === undefined) {
      return { kind: 'closed' }
    }
    if (seenResources.has(resourceId)) {
      return { kind: 'same_resource', resourceId }
    }
    seenResources.add(resourceId)
  }
  const states = new Map<string, ContractState>(
    contracts.map((contract) => [
      contract.id,
      {
        id: contract.id,
        resourceId: contract.resourceId,
        rewardPerUnit: contract.rewardPerUnitCredits,
        demandUnits: contract.demandUnits,
        committedUnits: contract.committedUnits,
      },
    ]),
  )
  const result = quoteDeliveryTrip(
    deliveryWeekOf(week),
    states,
    filled.map((line) => ({
      side: 'deliver',
      contractId: line.contractId,
      quantity: line.quantity,
    })),
    station.position,
    { speedUnitsPerMin: station.freighterSpeedUnitsPerMin },
    Math.floor(nowMs),
  )
  if (result.ok) {
    return { kind: 'priced', quote: result.quote }
  }
  switch (result.refusal.code) {
    case 'contract_demand_limit':
      return {
        kind: 'demand_limit',
        maxQuantities: new Map(
          result.refusal.lines.map((line) => [line.contractId, line.maxQuantity]),
        ),
      }
    case 'cycler_out_of_reach':
      return { kind: 'out_of_reach', lastDeliveryAtMs: result.refusal.lastDeliveryAt }
    case 'contract_closed':
    case 'contract_not_found':
      return { kind: 'closed' }
    case 'trip_mixed_destination':
      // Every line built here is a delivery line, so no trade line can be mixed in.
      throw new Error('unexpected refusal of a delivery estimate: trip_mixed_destination')
  }
}
