import type { ContractDemandLimitDetail, CyclerOutOfReachDetail } from '@beltwork/contracts'
import type {
  DeliveryLine,
  DeliveryTripRefusal,
  DeliveryTripStationRefusal,
} from '@beltwork/domain'
import { ApiError } from '../../errors/api-error.js'

/**
 * The refusals of the contract routes (`GET /v1/contracts`, `GET /v1/contracts/:contractId/leaderboard`,
 * `POST /v1/contracts/quotes`) and of a delivery commit (`POST /v1/trade/trips` with the
 * destination `cycler`) as `ApiError`s, which the error handler answers with their code. The domain
 * says why a delivery is refused (`deliveryTripStationRefusal`, `quoteDeliveryTrip`); this module
 * turns its refusal into the envelope of the route contract.
 */

/** A code of the contract routes and of a delivery commit that is sent without `details`. */
export type PlainContractErrorCode =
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

/** Failure of a contract route or of a delivery commit without details. */
export class ContractError extends ApiError<PlainContractErrorCode> {}

/**
 * The error of a refusal of the station (`deliveryTripStationRefusal`). These codes carry no
 * details: the station's level, freighters and inventory are the player's own, which the client
 * reads.
 *
 * @param refusal The refusal.
 * @returns The error to throw.
 */
export function deliveryStationRefusalError(refusal: DeliveryTripStationRefusal): ContractError {
  return new ContractError(refusal.code)
}

/**
 * The error of a refusal of the week, the cycler or the contracts (`quoteDeliveryTrip`):
 * `cycler_out_of_reach` with the station's last instant and the week's end,
 * `contract_demand_limit` with one detail per refused line (its index in the request and the
 * largest quantity its contract can still take), or a plain code.
 *
 * @param refusal The refusal.
 * @param lines The delivery lines of the request, in its order, for the paths of the details.
 * @returns The error to throw.
 */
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
