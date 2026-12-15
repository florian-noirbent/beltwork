import {
  assertStationState,
  stationBuildingStatus,
  toQuantity,
  type Quantity,
  type StationBuildingState,
  type StationInventory,
  type StationState,
} from '@beltwork/domain'
import { and, asc, eq, inArray } from 'drizzle-orm'
import type { StationRepository } from '../application/ports/station-repository.js'
import type { Tx } from '../db/client.js'
import { stationBuildings, stationInventory, stations } from '../db/schema.js'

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
 * @returns The building, with its running construction or upgrade when it has one.
 * @throws Error when only one of the two instants is stored, or when `status` is not the one the
 *   aggregate gives the building.
 */
function buildingFromRow(row: StoredBuilding): StationBuildingState {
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
    job: null,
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
 * `StationRepository` over the Drizzle schema. A state is stored in three tables: the station's
 * row in `stations` (`last_simulated_at`), its `station_buildings` rows and its
 * `station_inventory` rows. A building's running construction or upgrade is stored in
 * `upgrade_started_at` and `finish_at`, and its `status` is written from the aggregate
 * (`stationBuildingStatus`); the status is not part of the aggregate, which derives it from the
 * level and the timer.
 *
 * `save` writes, in this order: the station row when `lastSimulatedAt` changed; then the
 * buildings, deletes first, then updates, then inserts, so a building may take the slot or the
 * type of a building deleted in the same save; then the inventory, deletes, updates and inserts.
 * A building that moves into the slot of another building that stays is refused by the unique
 * index on the slot: no rule moves a building. Every row it inserts or updates gets
 * `next.lastSimulatedAt` as its `updated_at` (and `created_at` when inserted): the instant the
 * station was settled to, at which a settle applies its command (ADR-0003, section 2). A change
 * that the simulation dates earlier in the settled interval gets that instant as well.
 *
 * Inventory amounts are whole units in a `bigint` column that holds at most
 * `Number.MAX_SAFE_INTEGER` (ADR-0004), so every amount round-trips exactly. The repository does
 * not read or write the row's `consumption_remainder`: a new row takes its default of zero, and an
 * update leaves it as it is. Roadmap item `P4-03` adds it to the aggregate.
 *
 * Factory jobs are not stored yet: every building loads without a job, and `save` refuses a state
 * that holds one. Roadmap item `P3-03` reshapes `factory_jobs` and stores them.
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

    const inventoryRows = await tx
      .select({ resourceKey: stationInventory.resourceKey, amount: stationInventory.amount })
      .from(stationInventory)
      .where(eq(stationInventory.stationId, stationId))
      .orderBy(asc(stationInventory.resourceKey))

    const state: StationState = {
      id: stationRow.id,
      playerId: stationRow.playerId,
      position: { x: stationRow.x, y: stationRow.y },
      lastSimulatedAt: stationRow.lastSimulatedAt.getTime(),
      buildings: buildingRows.map(buildingFromRow),
      inventory: new Map(
        inventoryRows.map((row) => [row.resourceKey, toQuantity(row.amount, row.resourceKey)]),
      ),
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
    await this.saveInventory(tx, next.id, loaded.inventory, next.inventory, writtenAt)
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
    for (const building of next.buildings) {
      if (building.job !== null) {
        throw new Error(
          `cannot store the factory job of building ${building.id}: factory jobs are stored from roadmap item P3-03`,
        )
      }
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

  private async saveInventory(
    tx: Tx,
    stationId: string,
    loaded: StationInventory,
    next: StationInventory,
    writtenAt: Date,
  ): Promise<void> {
    const deletedKeys = [...loaded.keys()].filter((resourceKey) => !next.has(resourceKey))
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

    const inserted: Array<[string, Quantity]> = []
    for (const [resourceKey, amount] of next) {
      const before = loaded.get(resourceKey)
      if (before === undefined) {
        inserted.push([resourceKey, amount])
      } else if (before !== amount) {
        await tx
          .update(stationInventory)
          .set({ amount, updatedAt: writtenAt })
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
        inserted.map(([resourceKey, amount]) => ({
          stationId,
          resourceKey,
          amount,
          createdAt: writtenAt,
          updatedAt: writtenAt,
        })),
      )
    }
  }
}
