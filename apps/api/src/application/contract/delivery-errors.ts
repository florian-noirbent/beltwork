import type { ContractDemandLimitDetail, CyclerOutOfReachDetail } from '@beltwork/contracts'
import type {
  DeliveryLine,
  DeliveryTripRefusal,
  DeliveryTripStationRefusal,
} from '@beltwork/domain'
import { ApiError } from '../../errors/api-error.js'

type PlainContractErrorCode =
  | 'station_not_found'
  | 'wallet_not_found'
  | 'contract_week_not_found'
  | 'contract_not_found'
  | 'contract_locked'
  | 'contract_closed'
  | 'trip_mixed_destination'
  | 'no_free_freighter'
  | 'cargo_capacity_exceeded'
  | 'insufficient_inventory'

export class ContractError extends ApiError<PlainContractErrorCode> {}

export function deliveryStationRefusalError(refusal: DeliveryTripStationRefusal): ContractError {
  return new ContractError(refusal.code)
}

/** `contract_demand_limit` has one detail per refused line, with its index in the request. */
export function deliveryRefusalError(
  refusal: DeliveryTripRefusal,
  lines: readonly DeliveryLine[],
): ApiError {
  switch (refusal.code) {
    case 'trip_mixed_destination':
    case 'contract_closed':
      return new ContractError(refusal.code)
    case 'contract_not_found':
      return new ContractError('contract_not_found')
    case 'cycler_out_of_reach':
      return new ApiError('cycler_out_of_reach', [
        cyclerOutOfReachDetail(refusal.lastDeliveryAt, refusal.closesAt),
      ])
    case 'contract_demand_limit':
      return new ApiError(
        'contract_demand_limit',
        refusal.lines.map((line): ContractDemandLimitDetail => ({
          message: `${line.quantity} units exceed the ${line.maxQuantity} that contract ${line.contractId} can still take`,
          path: ['lines', lines.findIndex((request) => request.contractId === line.contractId)],
          contract_id: line.contractId,
          quantity: line.quantity,
          max_quantity: line.maxQuantity,
        })),
      )
  }
}

function cyclerOutOfReachDetail(
  lastDeliveryAt: number | null,
  closesAt: number,
): CyclerOutOfReachDetail {
  const last = lastDeliveryAt === null ? null : new Date(lastDeliveryAt).toISOString()
  return {
    message:
      last === null
        ? 'the freighter would meet the cycler after it has left the map: no delivery from this station reaches it this week'
        : `the freighter would meet the cycler after it has left the map: the last delivery from this station is accepted at ${last}`,
    last_delivery_at: last,
    closes_at: new Date(closesAt).toISOString(),
  }
}
