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

class ProductionCommandError extends ApiError<
  'station_not_found' | FactoryJobStartRefusal['code'] | FactoryJobStopRefusal['code']
> {}

/**
 * A job that runs or is blocked must be stopped first. A start is never refused for missing inputs:
 * the job is then `blocked` (ADR-0006, section 7).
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
 * The inputs of a running cycle come back, and the start pass may give them to another blocked job.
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
