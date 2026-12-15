import {
  assertStationState,
  DomainError,
  stationBuildingStatus,
  toQuantity,
  type ConsumptionRemainders,
  type FactoryJob,
  type MiningOperation,
  type StationBuildingState,
  type StationState,
} from '@beltwork/domain'
import { and, asc, eq, inArray, isNull } from 'drizzle-orm'
import type { StationRepository } from '../application/ports/station-repository.js'
import type { Tx } from '../db/client.js'
import {
  asteroid,
  factoryJobs,
  miningOperations,
  stationBuildings,
  stationInventory,
  stations,
} from '../db/schema.js'
import {
  factoryJobFromRow,
  factoryJobsEqual,
  factoryJobToColumns,
  type FactoryJobColumns,
} from './factory-job-rows.js'
import {
  miningOperationChanged,
  miningOperationChangingColumns,
  miningOperationFromRow,
  miningOperationInsertColumns,
} from './mining-operation-rows.js'

type StationBuildingRow = typeof stationBuildings.$inferSelect

/** The columns of a `station_buildings` row that the aggregate holds. */
type StoredBuilding = Pick<
  StationBuildingRow,
  'id' | 'buildingType' | 'slotIndex' | 'level' | 'status' | 'upgradeStartedAt' | 'finishAt'
>

/**
 * Turns a `station_buildings` row into a building of the aggregate. The row's checks keep its
 * `status` in step with its level and timer; the repository checks it again, so that a row the
 * aggregate would read with another status is refused rather than changed on its next save.
 *
 * @param row Stored building.
 * @param job The building's job, from its `factory_jobs` row, or `null` when it has none.
 * @returns The building, with its running construction or upgrade when it has one, and its job.
 * @throws Error when only one of the two instants is stored, or when `status` is not the one the
 *   aggregate gives the building.
 */
function buildingFromRow(row: StoredBuilding, job: FactoryJob | null): StationBuildingState {
  if ((row.upgradeStartedAt === null) !== (row.finishAt === null)) {
    throw new Error(
      `building ${row.id} stores only one of upgrade_started_at and finish_at, it needs both or neither`,
    )
  }
  const building: StationBuildingState = {
    id: row.id,
    buildingType: row.buildingType,
    slotIndex: row.slotIndex,
    level: row.level,
    upgrade:
      row.upgradeStartedAt === null || row.finishAt === null
        ? null
        : { startedAt: row.upgradeStartedAt.getTime(), finishAt: row.finishAt.getTime() },
    job,
  }
  const status = stationBuildingStatus(building)
  if (row.status !== status) {
    throw new Error(`building ${row.id} is stored as ${row.status} but its state is ${status}`)
  }
  return building
}

/**
 * The stored columns of a building of the aggregate, its station's id aside.
 *
 * @param building A building of the aggregate.
 * @returns The values of the row's building columns.
 */
function buildingColumns(building: StationBuildingState): Omit<StoredBuilding, 'id'> {
  return {
    buildingType: building.buildingType,
    slotIndex: building.slotIndex,
    level: building.level,
    status: stationBuildingStatus(building),
    upgradeStartedAt: building.upgrade ? new Date(building.upgrade.startedAt) : null,
    finishAt: building.upgrade ? new Date(building.upgrade.finishAt) : null,
  }
}

/**
 * Checks whether two buildings with the same id store different values.
 *
 * @param before Building as loaded.
 * @param after Building to store.
 * @returns `true` when at least one stored column differs.
 */
function buildingChanged(before: StationBuildingState, after: StationBuildingState): boolean {
  return (
    before.buildingType !== after.buildingType ||
    before.slotIndex !== after.slotIndex ||
    before.level !== after.level ||
    before.upgrade?.startedAt !== after.upgrade?.startedAt ||
    before.upgrade?.finishAt !== after.upgrade?.finishAt
  )
}

/**
 * `StationRepository` over the Drizzle schema. A state is stored in five tables: the station's
 * row in `stations` (`last_simulated_at`), its `station_buildings` rows, the `factory_jobs` row of
 * each building that has a job, its `station_inventory` rows, which hold the amount and the
 * consumption remainder of each resource, and the `mining_operations` rows of its active
 * operations. A building's running construction or upgrade is stored in
 * `upgrade_started_at` and `finish_at`, and its `status` is written from the aggregate
 * (`stationBuildingStatus`); the status is not part of the aggregate, which derives it from the
 * level and the timer.
 *
 * `save` writes, in this order: the station row when `lastSimulatedAt` changed; then the
 * buildings, deletes first, then updates, then inserts, so a building may take the slot or the
 * type of a building deleted in the same save; then the factory jobs, deletes, updates and
 * inserts, after the buildings they reference (the job of a deleted building goes with it, by the
 * cascade of its foreign key); then the inventory, deletes, updates and inserts; then the mining
 * operations, updates and inserts.
 * A building that moves into the slot of another building that stays is refused by the unique
 * index on the slot: no rule moves a building. Every row it inserts or updates gets
 * `next.lastSimulatedAt` as its `updated_at` (and `created_at` when inserted): the instant the
 * station was settled to, at which a settle applies its command (ADR-0003, section 2). A change
 * that the simulation dates earlier in the settled interval gets that instant as well.
 *
 * Inventory amounts are whole units in a `bigint` column that holds at most
 * `Number.MAX_SAFE_INTEGER` (ADR-0004), so every amount round-trips exactly. The
 * `consumption_remainder` of a row is the aggregate's consumption remainder of its resource in
 * millionths (ADR-0007, section 6): a row with a remainder of zero has no entry in
 * `consumptionRemainders`, and a resource without an entry is written with zero.
 *
 * A factory job is stored as one `factory_jobs` row per building (`factory-job-rows.ts` maps the
 * columns). A job keeps its row while its building keeps a job: a change of the job, even a new
 * job that replaces it, updates the row. The repository loads every job as stored, also one whose
 * blueprint the config no longer runs: removing such a job is a game rule, which the settle use
 * case applies with `removeUnrunnableFactoryJobs` before it simulates the state.
 *
 * `load` reads the station's mining operations that have no `completed_at`, in launch order, each
 * with the template of its asteroid, joined from `asteroid`: a template never changes, so this
 * reads nothing that another station writes. `save` inserts the operations a launch added and
 * updates those whose phase, quantities or return reason changed, also one that completed, which
 * the next `load` leaves out. An operation never leaves the aggregate otherwise, so a state that
 * drops one, or changes what its launch fixed, is refused.
 */
export class DrizzleStationRepository implements StationRepository<Tx> {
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
        x: stations.x,
        y: stations.y,
        lastSimulatedAt: stations.lastSimulatedAt,
      })
      .from(stations)
      .where(eq(stations.id, stationId))
      .limit(1)
    if (!stationRow) {
      return null
    }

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

    const inventoryRows = await tx
      .select({
        resourceKey: stationInventory.resourceKey,
        amount: stationInventory.amount,
        consumptionRemainder: stationInventory.consumptionRemainder,
      })
      .from(stationInventory)
      .where(eq(stationInventory.stationId, stationId))
      .orderBy(asc(stationInventory.resourceKey))

    const operationRows = await tx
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

    const state: StationState = {
      id: stationRow.id,
      playerId: stationRow.playerId,
      position: { x: stationRow.x, y: stationRow.y },
      lastSimulatedAt: stationRow.lastSimulatedAt.getTime(),
      buildings: buildingRows.map((row) =>
        buildingFromRow(row, jobsByBuilding.get(row.id) ?? null),
      ),
      inventory: new Map(
        inventoryRows.map((row) => [row.resourceKey, toQuantity(row.amount, row.resourceKey)]),
      ),
      consumptionRemainders: new Map(
        inventoryRows
          .filter((row) => row.consumptionRemainder !== 0)
          .map((row) => [row.resourceKey, row.consumptionRemainder]),
      ),
      miningOperations: operationRows.map(miningOperationFromRow),
    }
    assertStationState(state)
    return state
  }

  async save(tx: Tx, loaded: StationState, next: StationState): Promise<void> {
    this.assertSuccessor(loaded, next)
    const writtenAt = new Date(next.lastSimulatedAt)

    if (next.lastSimulatedAt !== loaded.lastSimulatedAt) {
      await tx
        .update(stations)
        .set({ lastSimulatedAt: writtenAt, updatedAt: writtenAt })
        .where(eq(stations.id, next.id))
    }

    await this.saveBuildings(tx, loaded, next, writtenAt)
    await this.saveJobs(tx, loaded, next, writtenAt)
    await this.saveInventory(tx, next.id, loaded, next, writtenAt)
    await this.saveMiningOperations(tx, loaded, next, writtenAt)
  }

  /**
   * Refuses a `next` state that `save` could not store or that breaks the rules of a settle.
   *
   * @param loaded State as loaded.
   * @param next State to store.
   */
  private assertSuccessor(loaded: StationState, next: StationState): void {
    assertStationState(next)
    if (
      next.id !== loaded.id ||
      next.playerId !== loaded.playerId ||
      next.position.x !== loaded.position.x ||
      next.position.y !== loaded.position.y
    ) {
      throw new Error(
        `cannot save station ${next.id} over station ${loaded.id}: the id, owner and position of a station never change`,
      )
    }
    if (next.lastSimulatedAt < loaded.lastSimulatedAt) {
      throw new Error(
        `cannot move station ${next.id} back in time from ${loaded.lastSimulatedAt} to ${next.lastSimulatedAt} (ADR-0003, section 2)`,
      )
    }
    const nextOperations = new Map(
      next.miningOperations.map((operation) => [operation.id, operation]),
    )
    for (const before of loaded.miningOperations) {
      const after = nextOperations.get(before.id)
      if (after === undefined) {
        throw new Error(
          `cannot save station ${next.id} without its mining operation ${before.id}: an operation stays in the state until it is saved complete`,
        )
      }
      if (!sameLaunch(before, after)) {
        throw new Error(
          `cannot save mining operation ${before.id} of station ${next.id} with another asteroid, launch instant, cargo capacity, flight time or launch estimate`,
        )
      }
    }
  }

  /**
   * Inserts the operations of `next` that `loaded` does not have, and updates those that changed.
   * `assertSuccessor` has refused a state that drops one.
   */
  private async saveMiningOperations(
    tx: Tx,
    loaded: StationState,
    next: StationState,
    writtenAt: Date,
  ): Promise<void> {
    const loadedById = new Map(
      loaded.miningOperations.map((operation) => [operation.id, operation]),
    )
    const inserted: MiningOperation[] = []
    for (const operation of next.miningOperations) {
      const before = loadedById.get(operation.id)
      if (!before) {
        inserted.push(operation)
      } else if (miningOperationChanged(before, operation)) {
        await tx
          .update(miningOperations)
          .set({ ...miningOperationChangingColumns(operation), updatedAt: writtenAt })
          .where(
            and(eq(miningOperations.id, operation.id), eq(miningOperations.stationId, next.id)),
          )
      }
    }

    if (inserted.length > 0) {
      await tx.insert(miningOperations).values(
        inserted.map((operation) => ({
          ...miningOperationInsertColumns(operation),
          stationId: next.id,
          createdAt: writtenAt,
          updatedAt: writtenAt,
        })),
      )
    }
  }

  private async saveBuildings(
    tx: Tx,
    loaded: StationState,
    next: StationState,
    writtenAt: Date,
  ): Promise<void> {
    const loadedById = new Map(loaded.buildings.map((building) => [building.id, building]))
    const nextIds = new Set(next.buildings.map((building) => building.id))

    const deletedIds = loaded.buildings
      .filter((building) => !nextIds.has(building.id))
      .map((building) => building.id)
    if (deletedIds.length > 0) {
      await tx
        .delete(stationBuildings)
        .where(
          and(eq(stationBuildings.stationId, next.id), inArray(stationBuildings.id, deletedIds)),
        )
    }

    const inserted: StationBuildingState[] = []
    for (const building of next.buildings) {
      const before = loadedById.get(building.id)
      if (!before) {
        inserted.push(building)
      } else if (buildingChanged(before, building)) {
        await tx
          .update(stationBuildings)
          .set({ ...buildingColumns(building), updatedAt: writtenAt })
          .where(and(eq(stationBuildings.id, building.id), eq(stationBuildings.stationId, next.id)))
      }
    }

    if (inserted.length > 0) {
      await tx.insert(stationBuildings).values(
        inserted.map((building) => ({
          id: building.id,
          stationId: next.id,
          ...buildingColumns(building),
          createdAt: writtenAt,
          updatedAt: writtenAt,
        })),
      )
    }
  }

  /**
   * Reads the factory jobs of a station.
   *
   * @returns The job of each building that has one, by building id.
   */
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

  /**
   * Writes the factory jobs of the buildings of `next`: deletes the row of a building whose job
   * ended, updates the row of a job that changed, and inserts the row of a new job. A building of
   * `loaded` that `next` deleted has lost its row already, by the cascade of the foreign key.
   */
  private async saveJobs(
    tx: Tx,
    loaded: StationState,
    next: StationState,
    writtenAt: Date,
  ): Promise<void> {
    const loadedJobs = new Map(loaded.buildings.map((building) => [building.id, building.job]))

    const deletedBuildingIds: string[] = []
    const updated: Array<{ buildingId: string; columns: FactoryJobColumns }> = []
    const inserted: Array<{ buildingId: string; columns: FactoryJobColumns }> = []
    for (const building of next.buildings) {
      const before = loadedJobs.get(building.id) ?? null
      const after = building.job
      if (after === null) {
        if (before !== null) {
          deletedBuildingIds.push(building.id)
        }
      } else if (before === null) {
        inserted.push({ buildingId: building.id, columns: factoryJobToColumns(building.id, after) })
      } else if (!factoryJobsEqual(before, after)) {
        updated.push({ buildingId: building.id, columns: factoryJobToColumns(building.id, after) })
      }
    }

    if (deletedBuildingIds.length > 0) {
      await tx
        .delete(factoryJobs)
        .where(
          and(
            eq(factoryJobs.stationId, next.id),
            inArray(factoryJobs.factoryBuildingId, deletedBuildingIds),
          ),
        )
    }

    for (const { buildingId, columns } of updated) {
      await tx
        .update(factoryJobs)
        .set({ ...columns, updatedAt: writtenAt })
        .where(
          and(eq(factoryJobs.factoryBuildingId, buildingId), eq(factoryJobs.stationId, next.id)),
        )
    }

    if (inserted.length > 0) {
      await tx.insert(factoryJobs).values(
        inserted.map(({ buildingId, columns }) => ({
          ...columns,
          stationId: next.id,
          factoryBuildingId: buildingId,
          createdAt: writtenAt,
          updatedAt: writtenAt,
        })),
      )
    }
  }

  /**
   * Writes the inventory rows of `next`: deletes the row of a resource it no longer holds, updates
   * the row whose amount or consumption remainder changed, and inserts the row of a new resource.
   */
  private async saveInventory(
    tx: Tx,
    stationId: string,
    loaded: StationState,
    next: StationState,
    writtenAt: Date,
  ): Promise<void> {
    const deletedKeys = [...loaded.inventory.keys()].filter(
      (resourceKey) => !next.inventory.has(resourceKey),
    )
    if (deletedKeys.length > 0) {
      await tx
        .delete(stationInventory)
        .where(
          and(
            eq(stationInventory.stationId, stationId),
            inArray(stationInventory.resourceKey, deletedKeys),
          ),
        )
    }

    const inserted: Array<{ resourceKey: string; columns: InventoryColumns }> = []
    for (const [resourceKey, amount] of next.inventory) {
      const columns = inventoryColumns(amount, next.consumptionRemainders, resourceKey)
      const before = loaded.inventory.get(resourceKey)
      if (before === undefined) {
        inserted.push({ resourceKey, columns })
      } else if (
        before !== amount ||
        remainderOf(loaded.consumptionRemainders, resourceKey) !== columns.consumptionRemainder
      ) {
        await tx
          .update(stationInventory)
          .set({ ...columns, updatedAt: writtenAt })
          .where(
            and(
              eq(stationInventory.stationId, stationId),
              eq(stationInventory.resourceKey, resourceKey),
            ),
          )
      }
    }

    if (inserted.length > 0) {
      await tx.insert(stationInventory).values(
        inserted.map(({ resourceKey, columns }) => ({
          stationId,
          resourceKey,
          ...columns,
          createdAt: writtenAt,
          updatedAt: writtenAt,
        })),
      )
    }
  }
}

/** The stored columns of an inventory row, its keys aside. */
type InventoryColumns = { amount: number; consumptionRemainder: number }

/** The consumption remainder of a resource, 0 when the aggregate has no entry for it. */
function remainderOf(remainders: ConsumptionRemainders, resourceKey: string): number {
  return remainders.get(resourceKey) ?? 0
}

/**
 * The stored columns of one inventory row of the aggregate.
 *
 * @param amount The amount held.
 * @param remainders The consumption remainders of the aggregate.
 * @param resourceKey The row's resource.
 * @returns The values of the row's amount and remainder columns.
 */
function inventoryColumns(
  amount: number,
  remainders: ConsumptionRemainders,
  resourceKey: string,
): InventoryColumns {
  return { amount, consumptionRemainder: remainderOf(remainders, resourceKey) }
}

/**
 * Checks that two states of an operation keep what its launch fixed: the columns that
 * `miningOperationChanged` does not compare, since the repository never updates them.
 */
function sameLaunch(before: MiningOperation, after: MiningOperation): boolean {
  return (
    before.asteroidId === after.asteroidId &&
    before.asteroidTemplateId === after.asteroidTemplateId &&
    before.startedAt === after.startedAt &&
    before.cargoCapacity === after.cargoCapacity &&
    before.travelMs === after.travelMs &&
    before.estimatedAsteroidRemainingUnits === after.estimatedAsteroidRemainingUnits &&
    before.asteroidRemainingUnitsAtLaunch === after.asteroidRemainingUnitsAtLaunch
  )
}
