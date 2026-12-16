import { quoteDeliveryTrip, type ContractState, type DeliveryTripQuote } from '@beltwork/domain'
import type { DeliveryLine } from './api'
import {
  deliveryWeekOf,
  type ContractStationView,
  type ContractView,
  type ContractWeekView,
} from './contractModels'

/**
 * The live estimate of a delivery trip, computed in the browser with `quoteDeliveryTrip` of
 * `@beltwork/domain`, the function the quote and the commit routes call, on the progress of the
 * last `GET /v1/contracts` and the browser's clock. The reward per unit is fixed for the week, so
 * only the progress of other players and the clock can change the answer of the route: the quote
 * confirms it, and the commit counts the lines under the cycler lock.
 */

/** The estimate of a delivery trip, or why the cycler would refuse it. */
export type DeliveryEstimate =
  | { readonly kind: 'empty' }
  | { readonly kind: 'priced'; readonly quote: DeliveryTripQuote }
  /** Lines over the demand left, each with the largest quantity that fits, by contract id. */
  | { readonly kind: 'demand_limit'; readonly maxQuantities: ReadonlyMap<string, number> }
  /** A freighter that leaves now meets the cycler after it has left the map. */
  | { readonly kind: 'out_of_reach'; readonly lastDeliveryAtMs: number | null }
  /** The week is over, or its contracts are not those of the current week. */
  | { readonly kind: 'closed' }
  /** Two lines are for contracts of one resource, which a trip cannot carry twice. */
  | { readonly kind: 'same_resource'; readonly resourceId: string }

/**
 * The lines that are filled in: a quantity of at least 1.
 *
 * @param lines The lines of the builder.
 * @returns The lines to price.
 */
export function filledDeliveryLines(lines: readonly DeliveryLine[]): DeliveryLine[] {
  return lines
    .filter((line) => Number.isSafeInteger(line.quantity) && line.quantity >= 1)
    .map(({ contractId, quantity }) => ({ contractId, quantity }))
}

/**
 * The units of a delivery trip: one leg carries them all, out to the cycler; it comes back empty.
 *
 * @param lines The lines.
 * @returns The sum of the filled quantities.
 */
export function deliveryCargoUnits(lines: readonly DeliveryLine[]): number {
  return filledDeliveryLines(lines).reduce((sum, line) => sum + line.quantity, 0)
}

/**
 * Prices a delivery trip that leaves at an instant, as the quote route would on the same progress.
 *
 * @param week The current week.
 * @param contracts The week's contracts.
 * @param station The player's station and freighter.
 * @param lines The lines; those with a quantity below 1 are left out, as not filled in yet.
 * @param nowMs The instant.
 * @returns The estimate, `empty` when no line has a quantity, or the refusal.
 */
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
