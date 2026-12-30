import type { StationSnapshotResponse } from '@beltwork/contracts'
import { driftAbility, setStationCourse, type Point } from '@beltwork/domain'
import {
  settleStationOfPlayerIdempotently,
  type IdempotentRequest,
} from '../application/idempotent-command.js'
import { AdvisoryLockKey, advisoryTransactionLock } from '../db/advisory-locks.js'
import { ApiError } from '../errors/api-error.js'
import { mapRules } from '../map/config.js'
import type { AppServices } from '../types/api.js'
import { readParkingArea } from './station-placement.js'
import { idempotentSettleDeps } from './station-settlement.js'
import { readStationSnapshot } from './station.service.js'

class StationCourseError extends ApiError<'station_not_found' | 'thrusters_required'> {}

/**
 * Sends the station towards `target` (ADR-0020). The `asteroidBeltTopUp` advisory lock makes the
 * courses, the returns of hidden stations and the belt top-ups run one after the other, so no two
 * stations choose the same parking spot. It comes after the station lock, as in
 * `returnHiddenStation`.
 */
export async function setStationCourseForPlayer(
  services: AppServices,
  playerId: string,
  target: Point,
  idempotency: IdempotentRequest<StationSnapshotResponse> | null = null,
): Promise<StationSnapshotResponse> {
  const now = services.clock.now()
  const snapshot = await settleStationOfPlayerIdempotently(
    idempotentSettleDeps(services),
    {
      playerId,
      effectiveAt: now.getTime(),
      trigger: 'command',
      prepareCommand: async (tx, settled) => {
        // Before the lock, which every player shares.
        if (driftAbility(settled, services.stationRules) === null) {
          throw new StationCourseError('thrusters_required')
        }
        await tx.execute(advisoryTransactionLock(AdvisoryLockKey.asteroidBeltTopUp))
        const area = await readParkingArea(tx, mapRules(services.catalog), settled.id, now)
        return (state, at) => {
          const result = setStationCourse(state, at, target, area, services.stationRules)
          if (!result.ok) {
            throw new StationCourseError(result.refusal.code)
          }
          return result.state
        }
      },
      idempotency,
    },
    (tx, settled) => readStationSnapshot(services, tx, settled),
  )
  if (!snapshot) {
    throw new StationCourseError('station_not_found')
  }
  return snapshot
}
