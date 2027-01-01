import {
  assertStationState,
  DomainError,
  toQuantity,
  type FactoryJob,
  type StationBuildingState,
  type StationState,
} from '@beltwork/domain'
import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm'
import { isDeepStrictEqual } from 'node:util'
import type { Ledger } from '../application/ports/ledger.js'
import type { StationRepository } from '../application/ports/station-repository.js'
import type { Tx } from '../db/client.js'
import {
  asteroid,
  factoryJobs,
  miningOperations,
  stationBuildings,
  stationConditions,
  stationInventory,
  stations,
} from '../db/schema.js'
import { byId, diffByKey } from './diff-by-key.js'
import { factoryJobFromRow, factoryJobsEqual, factoryJobToColumns } from './factory-job-rows.js'
import {
  miningOperationChanged,
  miningOperationChangingColumns,
  miningOperationFromRow,
  miningOperationInsertColumns,
  type StoredMiningOperation,
} from './mining-operation-rows.js'
import { buildingChanged, buildingColumns, buildingFromRow } from './station-building-rows.js'
import {
  stationConditionsEqual,
  stationConditionsFromRows,
  stationConditionToColumns,
} from './station-condition-rows.js'
import {
  driftingStationFromRow,
  stationPlaceColumns,
  stationPlaceToColumns,
} from './station-position.js'
import { loadIncomingCrates, saveReceivedCrates } from './station-help-crates.js'
import { stationQueueColumns, stationQueuesFromRow } from './station-queue-rows.js'
import { assertSuccessor, creditMovesBetween } from './station-successor.js'
import { loadActiveTrips, saveTrips } from './station-trade-trips.js'

type InventoryColumns = Pick<
  typeof stationInventory.$inferSelect,
  'amount' | 'consumptionRemainder'
>

/** The inventory rows of a state, by resource. A resource without a remainder stores zero. */
function inventoryColumns(state: StationState): Map<string, InventoryColumns> {
  return new Map(
    [...state.inventory].map(([resourceKey, amount]) => [
      resourceKey,
      { amount, consumptionRemainder: state.consumptionRemainders.get(resourceKey) ?? 0 },
    ]),
  )
}

/** The jobs of the buildings that have one, by building id. */
function jobsByBuildingId(buildings: readonly StationBuildingState[]): Map<string, FactoryJob> {
  return new Map(buildings.flatMap(({ id, job }) => (job === null ? [] : [[id, job] as const])))
}

/**
 * `StationRepository` over the Drizzle schema.
 *
 * `save` checks `next` against `loaded` (`station-successor.ts`) before its first write. The order of
 * its writes matters:
 * - Within a table, deletes come before updates and inserts, so that a new building may take the
 *   slot or the type of a deleted one. Moving a building into the slot of one that stays breaks the
 *   unique index: no rule does that.
 * - The buildings come before the factory jobs and the conditions, which reference them.
 * - The ledger comes last (ADR-0009, section 6; ADR-0011, sections 7 and 10). The commit of a trip
 *   to a hub writes the hub's account, so its caller holds the hub lock.
 *
 * A written row is dated `next.lastSimulatedAt`, the instant the station was settled to (ADR-0003,
 * section 2), also for a change the simulation dates earlier. Only ledger entries keep their own.
 */
export class DrizzleStationRepository implements StationRepository<Tx> {
  constructor(private readonly ledger: Ledger<Tx>) {}

  async findStationIdOfPlayer(tx: Tx, playerId: string): Promise<string | null> {
    const [row] = await tx
      .select({ id: stations.id })
      .from(stations)
      .where(eq(stations.playerId, playerId))
      .limit(1)
    return row?.id ?? null
  }

  async load(tx: Tx, stationId: string): Promise<StationState | null> {
    const [stationRow] = await tx
      .select({
        id: stations.id,
        playerId: stations.playerId,
        ...stationPlaceColumns,
        lastSimulatedAt: stations.lastSimulatedAt,
        vipUntil: stations.vipUntil,
        waitingBuilds: stations.waitingBuilds,
        waitingTrips: stations.waitingTrips,
      })
      .from(stations)
      .where(eq(stations.id, stationId))
      .limit(1)
    if (!stationRow) {
      return null
    }

    const buildings = await this.loadBuildings(tx, stationId)

    const inventoryRows = await tx
      .select({
        resourceKey: stationInventory.resourceKey,
        amount: stationInventory.amount,
        consumptionRemainder: stationInventory.consumptionRemainder,
      })
      .from(stationInventory)
      .where(eq(stationInventory.stationId, stationId))
      .orderBy(asc(stationInventory.resourceKey))

    const accounts = await this.ledger.findPlayerAccounts(tx, stationRow.playerId)

    const operationRows = await this.loadActiveOperationRows(tx, stationId)

    const state: StationState = {
      id: stationRow.id,
      playerId: stationRow.playerId,
      ...driftingStationFromRow(stationRow),
      lastSimulatedAt: stationRow.lastSimulatedAt.getTime(),
      buildings,
      inventory: new Map(
        inventoryRows.map((row) => [row.resourceKey, toQuantity(row.amount, row.resourceKey)]),
      ),
      tradeTrips: await loadActiveTrips(tx, stationId),
      incomingCrates: await loadIncomingCrates(tx, stationRow.playerId),
      walletCredits: accounts?.wallet.balance ?? 0,
      transitCredits: accounts?.transit.balance ?? 0,
      vipUntil: stationRow.vipUntil?.getTime() ?? null,
      ...stationQueuesFromRow(stationRow),
      asteroids: new Map(),
      consumptionRemainders: new Map(
        inventoryRows
          .filter((row) => row.consumptionRemainder !== 0)
          .map((row) => [row.resourceKey, row.consumptionRemainder]),
      ),
      miningOperations: operationRows.map(miningOperationFromRow),
      conditions: await this.loadConditions(tx, stationId),
    }
    assertStationState(state)
    return state
  }

  private async loadBuildings(tx: Tx, stationId: string): Promise<StationBuildingState[]> {
    const buildingRows = await tx
      .select({
        id: stationBuildings.id,
        buildingType: stationBuildings.buildingType,
        slotIndex: stationBuildings.slotIndex,
        level: stationBuildings.level,
        status: stationBuildings.status,
        upgradeStartedAt: stationBuildings.upgradeStartedAt,
        finishAt: stationBuildings.finishAt,
      })
      .from(stationBuildings)
      .where(eq(stationBuildings.stationId, stationId))
      .orderBy(asc(stationBuildings.slotIndex))

    const jobsByBuilding = await this.loadJobs(tx, stationId)
    for (const buildingId of jobsByBuilding.keys()) {
      if (!buildingRows.some((row) => row.id === buildingId)) {
        throw new DomainError(
          'invalid_station_state',
          `the stored factory job of building ${buildingId} belongs to station ${stationId}, which has no such building`,
        )
      }
    }

    return buildingRows.map((row) => buildingFromRow(row, jobsByBuilding.get(row.id) ?? null))
  }

  /** The factory jobs of a station, by building id. */
  private async loadJobs(tx: Tx, stationId: string): Promise<Map<string, FactoryJob>> {
    const rows = await tx
      .select({
        factoryBuildingId: factoryJobs.factoryBuildingId,
        blueprintKey: factoryJobs.blueprintKey,
        status: factoryJobs.status,
        blockedReason: factoryJobs.blockedReason,
        cycleStartedAt: factoryJobs.cycleStartedAt,
        cycleDurationMs: factoryJobs.cycleDurationMs,
        cycleOutputPermille: factoryJobs.cycleOutputPermille,
        cyclesCompleted: factoryJobs.cyclesCompleted,
        targetCycles: factoryJobs.targetCycles,
        outputRemainder: factoryJobs.outputRemainder,
      })
      .from(factoryJobs)
      .where(eq(factoryJobs.stationId, stationId))
    return new Map(
      rows.map(({ factoryBuildingId, ...columns }) => [
        factoryBuildingId,
        factoryJobFromRow(factoryBuildingId, columns),
      ]),
    )
  }

  /** An asteroid's template never changes, so the join reads nothing another station writes. */
  private loadActiveOperationRows(tx: Tx, stationId: string): Promise<StoredMiningOperation[]> {
    return tx
      .select({
        id: miningOperations.id,
        asteroidId: miningOperations.asteroidId,
        asteroidTemplateId: asteroid.templateId,
        status: miningOperations.status,
        startedAt: miningOperations.startedAt,
        phaseStartedAt: miningOperations.phaseStartedAt,
        phaseFinishAt: miningOperations.phaseFinishAt,
        completedAt: miningOperations.completedAt,
        cargoCapacity: miningOperations.cargoCapacity,
        travelMs: miningOperations.travelMs,
        miningRateUnitsPerMin: miningOperations.miningRateUnitsPerMin,
        quantity: miningOperations.quantity,
        quantityTarget: miningOperations.quantityTarget,
        returnReason: miningOperations.returnReason,
        estimatedAsteroidRemainingUnits: miningOperations.estimatedAsteroidRemainingUnits,
        asteroidRemainingUnitsAtLaunch: miningOperations.asteroidRemainingUnitsAtLaunch,
      })
      .from(miningOperations)
      .innerJoin(asteroid, eq(asteroid.id, miningOperations.asteroidId))
      .where(and(eq(miningOperations.stationId, stationId), isNull(miningOperations.completedAt)))
      .orderBy(asc(miningOperations.startedAt), asc(miningOperations.id))
  }

  private async loadConditions(tx: Tx, stationId: string) {
    const rows = await tx
      .select({
        kind: stationConditions.kind,
        buildingId: stationConditions.buildingId,
        buildingType: stationBuildings.buildingType,
        blueprintKey: stationConditions.blueprintKey,
        blockedReason: stationConditions.blockedReason,
        resourceKey: stationConditions.resourceKey,
        openedAt: stationConditions.openedAt,
        clearedAt: stationConditions.clearedAt,
        occurrences: stationConditions.occurrences,
      })
      .from(stationConditions)
      .leftJoin(stationBuildings, eq(stationBuildings.id, stationConditions.buildingId))
      .where(eq(stationConditions.stationId, stationId))
    return stationConditionsFromRows(rows)
  }

  /** Replaces all the records when any differs: a station has only a few. */
  private async saveConditions(tx: Tx, loaded: StationState, next: StationState): Promise<void> {
    if (stationConditionsEqual(loaded.conditions, next.conditions)) {
      return
    }
    await tx.delete(stationConditions).where(eq(stationConditions.stationId, next.id))
    if (next.conditions.length > 0) {
      await tx.insert(stationConditions).values(
        next.conditions.map((record) => ({
          stationId: next.id,
          ...stationConditionToColumns(record),
        })),
      )
    }
  }

  async save(tx: Tx, loaded: StationState, next: StationState): Promise<void> {
    assertSuccessor(loaded, next)
    const creditMoves = creditMovesBetween(loaded, next)
    const writtenAt = new Date(next.lastSimulatedAt)
    const queues = stationQueueColumns(next)
    const place = stationPlaceToColumns(next)

    if (
      next.lastSimulatedAt !== loaded.lastSimulatedAt ||
      next.vipUntil !== loaded.vipUntil ||
      !isDeepStrictEqual(queues, stationQueueColumns(loaded)) ||
      !isDeepStrictEqual(place, stationPlaceToColumns(loaded))
    ) {
      await tx
        .update(stations)
        .set({
          lastSimulatedAt: writtenAt,
          vipUntil: next.vipUntil === null ? null : new Date(next.vipUntil),
          updatedAt: writtenAt,
          ...queues,
          ...place,
        })
        .where(eq(stations.id, next.id))
    }

    await this.saveBuildings(tx, loaded, next, writtenAt)
    await this.saveJobs(tx, loaded, next, writtenAt)
    await this.saveConditions(tx, loaded, next)
    await this.saveInventory(tx, loaded, next, writtenAt)
    await this.saveMiningOperations(tx, loaded, next, writtenAt)
    await saveReceivedCrates(tx, loaded, next, writtenAt)
    await saveTrips(tx, this.ledger, loaded, next, creditMoves, writtenAt)
  }

  private async saveBuildings(
    tx: Tx,
    loaded: StationState,
    next: StationState,
    writtenAt: Date,
  ): Promise<void> {
    const { deleted, updated, inserted } = diffByKey(
      byId(loaded.buildings),
      byId(next.buildings),
      buildingChanged,
    )
    if (deleted.length > 0) {
      await tx
        .delete(stationBuildings)
        .where(and(eq(stationBuildings.stationId, next.id), inArray(stationBuildings.id, deleted)))
    }
    for (const [id, building] of updated) {
      await tx
        .update(stationBuildings)
        .set({ ...buildingColumns(building), updatedAt: writtenAt })
        .where(and(eq(stationBuildings.id, id), eq(stationBuildings.stationId, next.id)))
    }
    if (inserted.length > 0) {
      await tx.insert(stationBuildings).values(
        inserted.map(([id, building]) => ({
          id,
          stationId: next.id,
          ...buildingColumns(building),
          createdAt: writtenAt,
          updatedAt: writtenAt,
        })),
      )
    }
  }

  private async saveJobs(
    tx: Tx,
    loaded: StationState,
    next: StationState,
    writtenAt: Date,
  ): Promise<void> {
    // Only the buildings of `next`: the cascade has deleted the job of a deleted building.
    const loadedBuildings = byId(loaded.buildings)
    const { deleted, updated, inserted } = diffByKey(
      jobsByBuildingId(next.buildings.flatMap(({ id }) => loadedBuildings.get(id) ?? [])),
      jobsByBuildingId(next.buildings),
      (before, after) => !factoryJobsEqual(before, after),
    )
    if (deleted.length > 0) {
      await tx
        .delete(factoryJobs)
        .where(
          and(eq(factoryJobs.stationId, next.id), inArray(factoryJobs.factoryBuildingId, deleted)),
        )
    }
    for (const [buildingId, job] of updated) {
      await tx
        .update(factoryJobs)
        .set({ ...factoryJobToColumns(buildingId, job), updatedAt: writtenAt })
        .where(
          and(eq(factoryJobs.factoryBuildingId, buildingId), eq(factoryJobs.stationId, next.id)),
        )
    }
    if (inserted.length > 0) {
      await tx.insert(factoryJobs).values(
        inserted.map(([buildingId, job]) => ({
          ...factoryJobToColumns(buildingId, job),
          stationId: next.id,
          factoryBuildingId: buildingId,
          createdAt: writtenAt,
          updatedAt: writtenAt,
        })),
      )
    }
  }

  private async saveInventory(
    tx: Tx,
    loaded: StationState,
    next: StationState,
    writtenAt: Date,
  ): Promise<void> {
    const { deleted, updated, inserted } = diffByKey(
      inventoryColumns(loaded),
      inventoryColumns(next),
      (before, after) =>
        before.amount !== after.amount ||
        before.consumptionRemainder !== after.consumptionRemainder,
    )
    if (deleted.length > 0) {
      await tx
        .delete(stationInventory)
        .where(
          and(
            eq(stationInventory.stationId, next.id),
            inArray(stationInventory.resourceKey, deleted),
          ),
        )
    }
    if (updated.length > 0) {
      const changes = sql.join(
        updated.map(
          ([resourceKey, { amount, consumptionRemainder }]) =>
            sql`(${resourceKey}::text, ${amount}::bigint, ${consumptionRemainder}::integer)`,
        ),
        sql`, `,
      )
      await tx
        .update(stationInventory)
        .set({
          amount: sql`changes.amount`,
          consumptionRemainder: sql`changes.consumption_remainder`,
          updatedAt: writtenAt,
        })
        .from(sql`(values ${changes}) as changes (resource_key, amount, consumption_remainder)`)
        .where(
          and(
            eq(stationInventory.stationId, next.id),
            eq(stationInventory.resourceKey, sql`changes.resource_key`),
          ),
        )
    }
    if (inserted.length > 0) {
      await tx.insert(stationInventory).values(
        inserted.map(([resourceKey, columns]) => ({
          stationId: next.id,
          resourceKey,
          ...columns,
          createdAt: writtenAt,
          updatedAt: writtenAt,
        })),
      )
    }
  }

  /** Deletes nothing: `assertSuccessor` has refused a state that drops an operation. */
  private async saveMiningOperations(
    tx: Tx,
    loaded: StationState,
    next: StationState,
    writtenAt: Date,
  ): Promise<void> {
    const { updated, inserted } = diffByKey(
      byId(loaded.miningOperations),
      byId(next.miningOperations),
      miningOperationChanged,
    )
    for (const [id, operation] of updated) {
      await tx
        .update(miningOperations)
        .set({ ...miningOperationChangingColumns(operation), updatedAt: writtenAt })
        .where(and(eq(miningOperations.id, id), eq(miningOperations.stationId, next.id)))
    }
    if (inserted.length > 0) {
      await tx.insert(miningOperations).values(
        inserted.map(([, operation]) => ({
          ...miningOperationInsertColumns(operation),
          stationId: next.id,
          createdAt: writtenAt,
          updatedAt: writtenAt,
        })),
      )
    }
  }
}
