import { miningDurationMs } from '@beltwork/domain'
import { eq } from 'drizzle-orm'
import { asteroid, domainEvents, miningOperations, stations } from '../../../db/schema.js'
import { STATION_MINING_COMPLETED_EVENT_TYPE } from '../../mining.service.js'
import { lockAsteroidRow, lockMiningOperationRow } from '../../../db/row-locks.js'
import type { AppServices } from '../../../types/api.js'
import { createPlayerJournalEntry } from '../../journal.service.js'
import {
  parseMiningOperationPhasePayload,
  type MiningOperationPhasePayload,
} from '../payload-parsers.js'
import {
  deleteDomainEvent,
  isAsteroidOccupiedByMiningOperation,
  miningEventIdempotencyKey,
  sameTimestamp,
  touchStationSimulationTime,
  transitionToReturningAndEnqueue,
} from '../game-domain-event-utils.js'
import type { DomainEventHandlerDefinition } from '../types.js'
import { stationEventScope } from '../event-scope.js'

export const stationMiningRigArrivedEventHandler: DomainEventHandlerDefinition<
  MiningOperationPhasePayload,
  AppServices
> = {
  parsePayload: parseMiningOperationPhasePayload,
  async handle(input) {
    const rigConfig = input.services.miningDockRig
    await lockMiningOperationRow(input.tx, input.payload.operationId, input.stationId)

    const [operationRow] = await input.tx
      .select({
        id: miningOperations.id,
        stationId: miningOperations.stationId,
        asteroidId: miningOperations.asteroidId,
        status: miningOperations.status,
        phaseStartedAt: miningOperations.phaseStartedAt,
        completedAt: miningOperations.completedAt,
        cargoCapacity: miningOperations.cargoCapacity,
      })
      .from(miningOperations)
      .where(eq(miningOperations.id, input.payload.operationId))
      .limit(1)

    if (!operationRow || operationRow.stationId !== input.stationId) {
      input.services.logger.warn(
        { eventId: input.eventId },
        'domain_event_mining_arrival_missing_operation',
      )
      await deleteDomainEvent(input.tx, input.eventId)
      return
    }

    if (
      operationRow.completedAt ||
      operationRow.status !== 'flying_to_destination' ||
      !sameTimestamp(operationRow.phaseStartedAt, input.payload.phaseStartedAt)
    ) {
      await deleteDomainEvent(input.tx, input.eventId)
      return
    }

    const [stationRow] = await input.tx
      .select({
        x: stations.x,
        y: stations.y,
      })
      .from(stations)
      .where(eq(stations.id, input.stationId))
      .limit(1)

    // Lock order: station (taken by the processor), operation, then asteroid. The lock makes a
    // second rig that reaches the same asteroid wait until this one has committed, so it sees
    // this rig mining and turns around instead of failing on the active-mining index.
    await lockAsteroidRow(input.tx, operationRow.asteroidId)
    const [asteroidRow] = await input.tx
      .select({
        id: asteroid.id,
        x: asteroid.x,
        y: asteroid.y,
        remainingUnits: asteroid.remainingUnits,
        isDepleted: asteroid.isDepleted,
      })
      .from(asteroid)
      .where(eq(asteroid.id, operationRow.asteroidId))
      .limit(1)

    if (!stationRow || !asteroidRow) {
      input.services.logger.warn(
        { eventId: input.eventId },
        'domain_event_mining_arrival_missing_station_or_asteroid',
      )
      await deleteDomainEvent(input.tx, input.eventId)
      return
    }

    const isOccupied = await isAsteroidOccupiedByMiningOperation(
      input.tx,
      operationRow.asteroidId,
      operationRow.id,
    )

    if (isOccupied) {
      await transitionToReturningAndEnqueue(input.tx, {
        rigConfig,
        operationId: operationRow.id,
        stationId: input.stationId,
        stationX: stationRow.x,
        stationY: stationRow.y,
        asteroidX: asteroidRow.x,
        asteroidY: asteroidRow.y,
        effectiveAt: input.effectiveAt,
        returnReason: 'destination_occupied',
      })
      await touchStationSimulationTime(input.tx, input.stationId, input.effectiveAt)
      await createPlayerJournalEntry(input.tx, {
        stationId: input.stationId,
        eventType: 'station.mining.rig.arrived.v1',
        importance: 'warning',
        description: 'Mining rig arrived on an occupied destination!',
        occurredAt: input.effectiveAt,
        metadataJson: {
          operation_id: operationRow.id,
          asteroid_id: operationRow.asteroidId,
          outcome: 'occupied_destination',
        },
      })
      await deleteDomainEvent(input.tx, input.eventId)
      return
    }

    if (asteroidRow.isDepleted || asteroidRow.remainingUnits <= 0) {
      await transitionToReturningAndEnqueue(input.tx, {
        rigConfig,
        operationId: operationRow.id,
        stationId: input.stationId,
        stationX: stationRow.x,
        stationY: stationRow.y,
        asteroidX: asteroidRow.x,
        asteroidY: asteroidRow.y,
        effectiveAt: input.effectiveAt,
        returnReason: 'destination_depleted',
      })
      await touchStationSimulationTime(input.tx, input.stationId, input.effectiveAt)
      await createPlayerJournalEntry(input.tx, {
        stationId: input.stationId,
        eventType: 'station.mining.rig.arrived.v1',
        importance: 'warning',
        description: 'Mining rig arrived at a depleted destination!',
        occurredAt: input.effectiveAt,
        metadataJson: {
          operation_id: operationRow.id,
          asteroid_id: operationRow.asteroidId,
          outcome: 'depleted_destination',
        },
      })
      await deleteDomainEvent(input.tx, input.eventId)
      return
    }

    const quantityTarget = Math.min(operationRow.cargoCapacity, asteroidRow.remainingUnits)
    if (quantityTarget <= 0) {
      await transitionToReturningAndEnqueue(input.tx, {
        rigConfig,
        operationId: operationRow.id,
        stationId: input.stationId,
        stationX: stationRow.x,
        stationY: stationRow.y,
        asteroidX: asteroidRow.x,
        asteroidY: asteroidRow.y,
        effectiveAt: input.effectiveAt,
        returnReason: 'destination_depleted',
      })
      await touchStationSimulationTime(input.tx, input.stationId, input.effectiveAt)
      await createPlayerJournalEntry(input.tx, {
        stationId: input.stationId,
        eventType: 'station.mining.rig.arrived.v1',
        importance: 'warning',
        description: 'Mining rig arrived at a depleted destination!',
        occurredAt: input.effectiveAt,
        metadataJson: {
          operation_id: operationRow.id,
          asteroid_id: operationRow.asteroidId,
          outcome: 'depleted_destination',
        },
      })
      await deleteDomainEvent(input.tx, input.eventId)
      return
    }

    const miningPhaseStartedAt = input.effectiveAt
    const miningPhaseDuration = miningDurationMs(quantityTarget, rigConfig.miningSpeedUnitsPerMin)
    const miningPhaseFinishAt = new Date(miningPhaseStartedAt.getTime() + miningPhaseDuration)
    const miningPhaseStartedAtIso = miningPhaseStartedAt.toISOString()

    await input.tx
      .update(miningOperations)
      .set({
        status: 'mining',
        quantityTarget,
        asteroidRemainingUnitsAtMiningStart: asteroidRow.remainingUnits,
        phaseStartedAt: miningPhaseStartedAt,
        phaseFinishAt: miningPhaseFinishAt,
        dueAt: miningPhaseFinishAt,
        updatedAt: input.effectiveAt,
      })
      .where(eq(miningOperations.id, operationRow.id))

    await input.tx.insert(domainEvents).values({
      ...stationEventScope(input.stationId),
      eventType: STATION_MINING_COMPLETED_EVENT_TYPE,
      payloadJson: {
        operation_id: operationRow.id,
        phase_started_at: miningPhaseStartedAtIso,
      },
      idempotencyKey: miningEventIdempotencyKey(
        STATION_MINING_COMPLETED_EVENT_TYPE,
        operationRow.id,
        miningPhaseStartedAtIso,
      ),
      dueAt: miningPhaseFinishAt,
    })

    await touchStationSimulationTime(input.tx, input.stationId, input.effectiveAt)
    await createPlayerJournalEntry(input.tx, {
      stationId: input.stationId,
      eventType: 'station.mining.rig.arrived.v1',
      importance: 'info',
      description: 'Mining rig arrived at destination',
      occurredAt: input.effectiveAt,
      metadataJson: {
        operation_id: operationRow.id,
        asteroid_id: operationRow.asteroidId,
        outcome: 'started_mining',
      },
    })
    await deleteDomainEvent(input.tx, input.eventId)
  },
}
