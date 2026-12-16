import {
  assertStationState,
  DomainError,
  stationBuildingStatus,
  toQuantity,
  isDeliveryTrip,
  TRADE_TRIP_PHASES,
  tradeTripCommitCredits,
  type ConsumptionRemainders,
  type FactoryJob,
  type LedgerMovement,
  type MiningOperation,
  type StationBuildingState,
  type StationState,
  type TradeTrip,
} from '@beltwork/domain'
import { and, asc, eq, inArray, isNull, ne } from 'drizzle-orm'
import type { Ledger, PlayerAccounts } from '../application/ports/ledger.js'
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
  tradeTripLines,
  tradeTrips,
} from '../db/schema.js'
import {
  factoryJobFromRow,
  factoryJobsEqual,
  factoryJobToColumns,
  type FactoryJobColumns,
} from './factory-job-rows.js'
import {
  stationConditionsEqual,
  stationConditionsFromRows,
  stationConditionToColumns,
} from './station-condition-rows.js'
import {
  miningOperationChanged,
  miningOperationChangingColumns,
  miningOperationFromRow,
  miningOperationInsertColumns,
} from './mining-operation-rows.js'
import {
  deliveryTripCommitMovements,
  STORED_TRIP_COLUMNS,
  STORED_TRIP_LINE_COLUMNS,
  tradeTripCommitEqual,
  tradeTripCommitMovements,
  tradeTripFromRows,
  tradeTripLineRowValues,
  tradeTripRowValues,
  transitReleaseMovement,
  transitReleases,
  type StoredTradeTripLine,
  type TransitRelease,
} from './trade-trip-rows.js'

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
 * `StationRepository` over the Drizzle schema. A state is stored in the station's row in
 * `stations` (`last_simulated_at`), its `station_buildings` rows, the `factory_jobs` row of each
 * building that has a job, its `station_inventory` rows, which hold the amount and the
 * consumption remainder of each resource, the `mining_operations` rows of its active operations,
 * its `trade_trips` rows with their `trade_trip_lines`, and the balances of its owner's `wallet`
 * and `transit` rows of `accounts`. A building's running construction or upgrade is stored in
 * `upgrade_started_at` and `finish_at`, and its `status` is written from the aggregate
 * (`stationBuildingStatus`); the status is not part of the aggregate, which derives it from the
 * level and the timer.
 *
 * `save` writes, in this order: the station row when `lastSimulatedAt` changed; then the
 * buildings, deletes first, then updates, then inserts, so a building may take the slot or the
 * type of a building deleted in the same save; then the factory jobs, deletes, updates and
 * inserts, after the buildings they reference (the job of a deleted building goes with it, by the
 * cascade of its foreign key); then the inventory, deletes, updates and inserts; then the mining
 * operations, updates and inserts; then the phase of every trade trip that moved, and the rows of
 * every trip a commit added; and last the ledger. A building that moves into the slot of another building that stays is refused by the
 * unique index on the slot: no rule moves a building. Every row it inserts or updates gets
 * `next.lastSimulatedAt` as its `updated_at` (and `created_at` when inserted): the instant the
 * station was settled to, at which a settle applies its command (ADR-0003, section 2). A change
 * that the simulation dates earlier in the settled interval gets that instant as well, except the
 * ledger entries.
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
 *
 * The aggregate holds the trade trips that are not `completed` (`trade-trip-rows.ts` maps the
 * columns). A save writes only the phase of a loaded trip: the rest of a trip is fixed at commit.
 * It refuses a state that drops a trip (no recall, D20), changes a value fixed at commit or moves a
 * phase back. A trip that the simulation completed is written as `completed` and is not loaded
 * again. A trip that `next` adds is one a commit made, the trip commit of roadmap item `P6-05`
 * (`commitTradeTrip`) or the delivery commit of `P6-18`: it must be `outbound` and launched at
 * `next.lastSimulatedAt`, the settle instant at which the command ran. `save` inserts its
 * `trade_trips` row and its lines, and posts the ledger transaction of its commit, dated at its
 * launch. For a trip to a hub (`tradeTripCommitMovements`, ADR-0009, section 6) that transaction
 * moves credits from and to the hub's account, which only the holder of the hub lock may write:
 * the trip commit takes it before the command runs. For a delivery trip
 * (`deliveryTripCommitMovements`, ADR-0011, sections 7 and 10) it moves each line's reward from
 * the contract account of the contract's issuer to transit.
 *
 * The balances are the player's ledger accounts, which only the `Ledger` port writes. For each
 * trip that left `outbound` between the two states and left credits in transit, `save` posts one
 * `transit_release` transaction from transit to the wallet through that port, dated at the trip's
 * `arriveAt` (ADR-0009, section 6), then the commit transaction of each added trip. Before it
 * writes anything, it checks that the balances of `next` are those of `loaded` changed by exactly
 * these releases and commits. A player created before the ledger has no account: the state then
 * holds zero balances, the invariant on the transit balance leaves it no trip that releases
 * credits, and the trip commit refuses such a player before it adds a trip.
 */
export class DrizzleStationRepository implements StationRepository<Tx> {
  /**
   * @param ledger The ledger, through which the repository reads the player's balances and posts
   *   the transit releases.
   */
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

    const accounts = await this.ledger.findPlayerAccounts(tx, stationRow.playerId)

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
      tradeTrips: await this.loadActiveTrips(tx, stationId),
      walletCredits: accounts?.wallet.balance ?? 0,
      transitCredits: accounts?.transit.balance ?? 0,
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

  /**
   * The condition records of a station (roadmap item `P4-07`), with the type of the building that
   * a blocked job's record names.
   */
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

  /**
   * Writes the condition records of `next` when they differ from those of `loaded`: a station has
   * a few of them, so the repository replaces them all rather than track each row. It runs after
   * the buildings are saved, since a blocked job's record names its building.
   */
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
    this.assertSuccessor(loaded, next)
    const { releases, commits } = this.creditMovesBetween(loaded, next)
    const writtenAt = new Date(next.lastSimulatedAt)

    if (next.lastSimulatedAt !== loaded.lastSimulatedAt) {
      await tx
        .update(stations)
        .set({ lastSimulatedAt: writtenAt, updatedAt: writtenAt })
        .where(eq(stations.id, next.id))
    }

    await this.saveBuildings(tx, loaded, next, writtenAt)
    await this.saveJobs(tx, loaded, next, writtenAt)
    await this.saveConditions(tx, loaded, next)
    await this.saveInventory(tx, next.id, loaded, next, writtenAt)
    await this.saveMiningOperations(tx, loaded, next, writtenAt)
    await this.saveTripPhases(tx, loaded, next, writtenAt)
    await this.insertCommittedTrips(tx, next.id, commits, writtenAt)
    await this.postCredits(tx, next.playerId, releases, commits)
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
    this.assertTripSuccessors(loaded, next)
  }

  /**
   * Refuses trips of `next` that are not later states of the trips of `loaded` or new commits: a
   * trip added that is not `outbound` or was not launched at the settle instant, a trip dropped
   * (D20), a value fixed at commit changed, or a phase moved back.
   */
  private assertTripSuccessors(loaded: StationState, next: StationState): void {
    const nextById = new Map(next.tradeTrips.map((trip) => [trip.id, trip]))
    for (const added of addedTrips(loaded, next)) {
      if (added.phase !== 'outbound' || added.launchedAt !== next.lastSimulatedAt) {
        throw new Error(
          `cannot save trade trip ${added.id} of station ${next.id}: a trip is added only by its commit, outbound and launched at the settle instant ${next.lastSimulatedAt}`,
        )
      }
    }
    for (const before of loaded.tradeTrips) {
      const after = nextById.get(before.id)
      if (after === undefined) {
        throw new Error(
          `cannot drop trade trip ${before.id} of station ${next.id}: a committed trip is never recalled (D20)`,
        )
      }
      if (!tradeTripCommitEqual(before, after)) {
        throw new Error(
          `cannot change trade trip ${before.id} of station ${next.id}: only its phase changes after the commit`,
        )
      }
      if (TRADE_TRIP_PHASES.indexOf(after.phase) < TRADE_TRIP_PHASES.indexOf(before.phase)) {
        throw new Error(
          `cannot move trade trip ${before.id} of station ${next.id} back from ${before.phase} to ${after.phase}`,
        )
      }
    }
  }

  /**
   * The transit releases and the trip commits between two states, checked against their balances:
   * `next` must hold the balances of `loaded` with exactly these releases moved from transit to the
   * wallet and these commits applied (each takes its wallet part and adds its transit part,
   * `tradeTripCommitCredits`), since the repository changes balances only by posting them.
   */
  private creditMovesBetween(
    loaded: StationState,
    next: StationState,
  ): { readonly releases: TransitRelease[]; readonly commits: TradeTrip[] } {
    const releases = transitReleases(
      loaded.tradeTrips,
      new Map(next.tradeTrips.map((trip) => [trip.id, trip])),
    )
    const commits = addedTrips(loaded, next)
    const released = releases.reduce((sum, release) => sum + release.credits, 0)
    let paidFromWallet = 0
    let leftInTransit = 0
    for (const trip of commits) {
      const credits = tradeTripCommitCredits(trip.lines)
      paidFromWallet += credits.purchaseFromWalletCredits
      leftInTransit += credits.transitCredits
    }
    if (
      next.walletCredits !== loaded.walletCredits + released - paidFromWallet ||
      next.transitCredits !== loaded.transitCredits - released + leftInTransit
    ) {
      throw new Error(
        `cannot save the balances of station ${next.id}: wallet ${loaded.walletCredits} to ${next.walletCredits} and transit ${loaded.transitCredits} to ${next.transitCredits} do not match the ${released} credits that its trade trips released and the ${commits.length} trips it committed`,
      )
    }
    return { releases, commits }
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
   * Reads the trade trips of a station that are not completed, with their lines.
   *
   * @returns The trips in launch order, then by id; the lines of each by resource id.
   */
  private async loadActiveTrips(tx: Tx, stationId: string): Promise<TradeTrip[]> {
    const tripRows = await tx
      .select(STORED_TRIP_COLUMNS)
      .from(tradeTrips)
      .where(and(eq(tradeTrips.stationId, stationId), ne(tradeTrips.phase, 'completed')))
      .orderBy(asc(tradeTrips.launchedAt), asc(tradeTrips.id))
    if (tripRows.length === 0) {
      return []
    }

    const lineRows = await tx
      .select({ tripId: tradeTripLines.tripId, ...STORED_TRIP_LINE_COLUMNS })
      .from(tradeTripLines)
      .where(
        inArray(
          tradeTripLines.tripId,
          tripRows.map((row) => row.id),
        ),
      )
      .orderBy(asc(tradeTripLines.tripId), asc(tradeTripLines.resourceId))
    const linesByTrip = new Map<string, StoredTradeTripLine[]>()
    for (const { tripId, ...line } of lineRows) {
      linesByTrip.set(tripId, [...(linesByTrip.get(tripId) ?? []), line])
    }
    return tripRows.map((row) => tradeTripFromRows(row, linesByTrip.get(row.id) ?? []))
  }

  /** Writes the phase of every trade trip whose phase changed. */
  private async saveTripPhases(
    tx: Tx,
    loaded: StationState,
    next: StationState,
    writtenAt: Date,
  ): Promise<void> {
    const loadedPhases = new Map(loaded.tradeTrips.map((trip) => [trip.id, trip.phase]))
    for (const trip of next.tradeTrips) {
      if (loadedPhases.get(trip.id) !== trip.phase) {
        await tx
          .update(tradeTrips)
          .set({ phase: trip.phase, updatedAt: writtenAt })
          .where(and(eq(tradeTrips.id, trip.id), eq(tradeTrips.stationId, next.id)))
      }
    }
  }

  /**
   * Inserts the `trade_trips` row and the `trade_trip_lines` rows of each trip a commit added.
   */
  private async insertCommittedTrips(
    tx: Tx,
    stationId: string,
    trips: readonly TradeTrip[],
    writtenAt: Date,
  ): Promise<void> {
    if (trips.length === 0) {
      return
    }
    await tx.insert(tradeTrips).values(
      trips.map((trip) => ({
        ...tradeTripRowValues(trip),
        stationId,
        createdAt: writtenAt,
        updatedAt: writtenAt,
      })),
    )
    await tx.insert(tradeTripLines).values(trips.flatMap(tradeTripLineRowValues))
  }

  /**
   * Posts each release as one `transit_release` transaction, dated at the trip's arrival, then the
   * ledger transaction of each committed trip, dated at its launch. The releases come first: they
   * are dated earlier, and a commit may spend in the wallet what they released.
   *
   * @throws Error when there is something to post and the player has no accounts, a committed
   *   trip's hub has no account, or a contract of a committed delivery trip has no paying account.
   */
  private async postCredits(
    tx: Tx,
    playerId: string,
    releases: readonly TransitRelease[],
    commits: readonly TradeTrip[],
  ): Promise<void> {
    if (releases.length === 0 && commits.length === 0) {
      return
    }
    const accounts = await this.ledger.findPlayerAccounts(tx, playerId)
    if (accounts === null) {
      throw new Error(`cannot post the trade credits of player ${playerId}, who has no accounts`)
    }
    for (const release of releases) {
      await this.ledger.post(tx, {
        effectiveAt: new Date(release.effectiveAt),
        movements: [transitReleaseMovement(release, accounts)],
      })
    }
    for (const trip of commits) {
      const movements = await this.commitMovements(tx, trip, accounts)
      if (movements.length > 0) {
        await this.ledger.post(tx, { effectiveAt: new Date(trip.launchedAt), movements })
      }
    }
  }

  /**
   * The movements of the ledger transaction of a committed trip: from the hub's account for a trip
   * to a hub (`tradeTripCommitMovements`), from the issuers' contract accounts for a delivery trip
   * (`deliveryTripCommitMovements`).
   */
  private async commitMovements(
    tx: Tx,
    trip: TradeTrip,
    accounts: PlayerAccounts,
  ): Promise<LedgerMovement[]> {
    if (isDeliveryTrip(trip)) {
      const contractAccounts = await this.ledger.findContractAccountIds(
        tx,
        trip.lines.map((line) => line.contractId),
      )
      return deliveryTripCommitMovements(trip, contractAccounts, accounts.transit.id)
    }
    const hub = await this.ledger.findHubAccountId(tx, trip.hubId)
    if (hub === null) {
      throw new Error(`cannot commit trade trip ${trip.id}: hub ${trip.hubId} has no account`)
    }
    return tradeTripCommitMovements(trip.lines, {
      hub,
      wallet: accounts.wallet.id,
      transit: accounts.transit.id,
    })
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
    before.miningRateUnitsPerMin === after.miningRateUnitsPerMin &&
    before.estimatedAsteroidRemainingUnits === after.estimatedAsteroidRemainingUnits &&
    before.asteroidRemainingUnitsAtLaunch === after.asteroidRemainingUnitsAtLaunch
  )
}

/**
 * The trips of `next` that `loaded` does not have: those a trip commit added.
 *
 * @param loaded State as loaded.
 * @param next State to store.
 * @returns The added trips, in the order of `next`.
 */
function addedTrips(loaded: StationState, next: StationState): TradeTrip[] {
  const loadedIds = new Set(loaded.tradeTrips.map((trip) => trip.id))
  return next.tradeTrips.filter((trip) => !loadedIds.has(trip.id))
}
