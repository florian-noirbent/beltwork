import type { MiningOperation, MiningPhase } from '@beltwork/domain'
import { eq } from 'drizzle-orm'
import type { Tx } from '../../db/client.js'
import { lockMiningOperationRow } from '../../db/row-locks.js'
import { domainEvents } from '../../db/schema.js'
import {
  loadMiningOperation,
  loadMiningStation,
  type MiningStation,
} from '../../infra/mining-operations.js'
import type { AppServices } from '../../types/api.js'
import type { MiningOperationPhasePayload } from './payload-parsers.js'
import type { StationDomainEventContext } from './types.js'

export async function deleteDomainEvent(tx: Tx, eventId: string): Promise<void> {
  await tx.delete(domainEvents).where(eq(domainEvents.id, eventId))
}

/** Context of a mining phase handler: a station-scoped event with a phase payload. */
export type MiningPhaseEventInput = StationDomainEventContext<AppServices> & {
  payload: MiningOperationPhasePayload
}

/** The operation a mining phase event ends, and its station. */
export type MiningPhaseEventSubject = {
  operation: MiningOperation
  station: MiningStation
}

/**
 * The load step of a mining phase handler. It locks the event's operation (after the station
 * lock the processor holds), loads it and its station, and checks that the event still ends the
 * operation's current phase. When it does not, the event is deleted and `null` returned:
 *
 * - the operation or the station is gone: with a warning `<logPrefix>_missing_operation` or
 *   `<logPrefix>_missing_station`;
 * - the operation is complete, in another phase, or in a later run of the phase (its
 *   `phase_started_at` differs from the payload's), because a recall or an earlier event moved it
 *   on: silently, since such a stale event is expected.
 *
 * @param input Context of the handler.
 * @param phase Phase the event type ends.
 * @param logPrefix Prefix of the warning keys, such as `domain_event_mining_arrival`.
 * @returns The operation in `phase` and its station, or `null` when the event was dropped.
 */
export async function loadMiningPhaseEventSubject(
  input: MiningPhaseEventInput,
  phase: MiningPhase,
  logPrefix: string,
): Promise<MiningPhaseEventSubject | null> {
  await lockMiningOperationRow(input.tx, input.payload.operationId, input.stationId)
  const operation = await loadMiningOperation(input.tx, input.stationId, input.payload.operationId)
  if (!operation) {
    input.services.logger.warn({ eventId: input.eventId }, `${logPrefix}_missing_operation`)
    await deleteDomainEvent(input.tx, input.eventId)
    return null
  }

  if (
    operation.completedAt !== null ||
    operation.phase !== phase ||
    operation.phaseStartedAt !== input.payload.phaseStartedAt.getTime()
  ) {
    await deleteDomainEvent(input.tx, input.eventId)
    return null
  }

  const station = await loadMiningStation(input.tx, input.stationId)
  if (!station) {
    input.services.logger.warn({ eventId: input.eventId }, `${logPrefix}_missing_station`)
    await deleteDomainEvent(input.tx, input.eventId)
    return null
  }
  return { operation, station }
}
