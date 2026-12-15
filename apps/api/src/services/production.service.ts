import type { StationSnapshotResponse } from '@beltwork/contracts'
import {
  startFactoryJob,
  stopFactoryJob,
  type FactoryJobOrder,
  type FactoryJobStartRefusal,
  type FactoryJobStopRefusal,
} from '@beltwork/domain'
import type { IdempotentRequest } from '../application/idempotent-command.js'
import type { StationCommand } from '../application/settle-station.js'
import { ApiError } from '../errors/api-error.js'
import type { AppServices } from '../types/api.js'
import { settleAndSnapshot } from './station.service.js'

/** Failure of a production command, answered by the error handler with its code. */
export class ProductionCommandError extends ApiError<
  'station_not_found' | FactoryJobStartRefusal['code'] | FactoryJobStopRefusal['code']
> {}

/**
 * Starts a factory job in a building of the player's station
 * (`PUT /v1/station/buildings/:buildingId/production`, ADR-0006, section 7): settles the station
 * and applies `startFactoryJob` at the settle instant, in one transaction. Any job the building
 * has is replaced as if it were stopped first. The settle then runs the start pass, so the
 * snapshot shows the new job `running` when its first cycle could start and `blocked` otherwise:
 * a start is never refused for missing inputs.
 *
 * @param services Application services.
 * @param playerId Owner of the station.
 * @param buildingId The factory building.
 * @param order Blueprint and batch target.
 * @param idempotency The idempotency key of the request, or `null` (`settleAndSnapshot`).
 * @returns The snapshot after the start, or the stored one of the key's first request.
 * @throws ProductionCommandError for a player without a station, a building that is not the
 *   station's, an unknown blueprint, a blueprint that the building does not run, a building under
 *   construction or below the blueprint's `building_level_min`, or a batch above
 *   `global_rules.max_batch_cycles`.
 */
export async function startProductionForPlayer(
  services: AppServices,
  playerId: string,
  buildingId: string,
  order: FactoryJobOrder,
  idempotency: IdempotentRequest<StationSnapshotResponse> | null = null,
): Promise<StationSnapshotResponse> {
  const command: StationCommand = (state) => {
    const started = startFactoryJob(state, buildingId, order, services.stationRules)
    if (!started.ok) {
      throw new ProductionCommandError(started.refusal.code)
    }
    return started.state
  }
  return orStationNotFound(await settleAndSnapshot(services, playerId, command, idempotency))
}

/**
 * Stops the factory job of a building of the player's station
 * (`DELETE /v1/station/buildings/:buildingId/production`, ADR-0006, section 7): settles the
 * station and applies `stopFactoryJob` at the settle instant, in one transaction. The inputs of a
 * running cycle come back, and the settle's start pass may give them to another blocked job.
 *
 * @param services Application services.
 * @param playerId Owner of the station.
 * @param buildingId The factory building.
 * @param idempotency The idempotency key of the request, or `null` (`settleAndSnapshot`).
 * @returns The snapshot after the stop, or the stored one of the key's first request.
 * @throws ProductionCommandError for a player without a station, a building that is not the
 *   station's, or a building without a job.
 */
export async function stopProductionForPlayer(
  services: AppServices,
  playerId: string,
  buildingId: string,
  idempotency: IdempotentRequest<StationSnapshotResponse> | null = null,
): Promise<StationSnapshotResponse> {
  const command: StationCommand = (state) => {
    const stopped = stopFactoryJob(state, buildingId, services.stationRules)
    if (!stopped.ok) {
      throw new ProductionCommandError(stopped.refusal.code)
    }
    return stopped.state
  }
  return orStationNotFound(await settleAndSnapshot(services, playerId, command, idempotency))
}

function orStationNotFound(snapshot: StationSnapshotResponse | null): StationSnapshotResponse {
  if (!snapshot) {
    throw new ProductionCommandError('station_not_found')
  }
  return snapshot
}
