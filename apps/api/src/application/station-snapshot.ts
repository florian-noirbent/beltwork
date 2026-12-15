import type {
  ActiveMiningOperation,
  BuildableBuilding,
  StationFactoryJob,
  StationSnapshotResponse,
} from '@beltwork/contracts'
import {
  constructionCost,
  constructionDurationMs,
  miningRateUnitsPerMin,
  stationBuildingLevels,
  stationBuildingStatus,
  unmetPrerequisites,
  type BuildingConstruction,
  type BuildingLevels,
  type FactoryJob,
  type StationState,
} from '@beltwork/domain'
import { miningDocksCapacity, type MiningDockRigConfig } from '../services/mining-config.service.js'

/** A building type players may build, as the snapshot shows it: its name and its construction. */
export type BuildableBuildingDefinition = BuildingConstruction & {
  /** Building id in `buildings.json`. */
  readonly id: string
  /** Display name. */
  readonly name: string
}

/** What the station snapshot shows beside the station aggregate. */
export type StationSnapshotContext = {
  /**
   * Every building the game lets a station build (`enabled` in `buildings.json`), in the order
   * the snapshot lists them. The snapshot leaves out the types the station already has.
   */
  buildableBuildings: readonly BuildableBuildingDefinition[]
  /** Rig settings of the mining docks, for the rig capacity and the docks' mining rate. */
  miningDockRig: Pick<
    MiningDockRigConfig,
    'rigSlotScaling' | 'miningRateScaling' | 'miningSpeedUnitsPerMin'
  >
  /**
   * The station's mining operations that have not completed, in the order the snapshot lists
   * them. They are part of the aggregate since roadmap item `P5-09`; the snapshot takes them as
   * rows read after the settle saved them, with the asteroid position and the player's scan,
   * which the aggregate does not hold.
   */
  activeMiningOperations: readonly ActiveMiningOperation[]
}

/**
 * Compares two strings by UTF-16 code units, the order of `Array.prototype.sort` without a
 * comparator and of PostgreSQL's `C` collation.
 */
function compareCodeUnits(a: string, b: string): number {
  if (a < b) {
    return -1
  }
  return a > b ? 1 : 0
}

/**
 * What constructing a building takes on a station: the cost and duration of level 1
 * (`constructionCost`, `constructionDurationMs`) and the prerequisites the station does not meet.
 *
 * @param building The building's definition.
 * @param levels Built levels of the station's buildings.
 * @returns The buildable entry of the snapshot.
 */
function toBuildableBuilding(
  building: BuildableBuildingDefinition,
  levels: BuildingLevels,
): BuildableBuilding {
  return {
    id: building.id,
    name: building.name,
    cost: Object.entries(constructionCost(building, 1)).map(([resourceKey, amount]) => ({
      resource_key: resourceKey,
      amount,
    })),
    duration_sec: constructionDurationMs(building, 1) / 1000,
    unmet_prerequisites: unmetPrerequisites(building.unlock_prereqs.buildings_required, levels).map(
      (requirement) => ({
        building_type: requirement.buildingId,
        level: requirement.level,
        current_level: levels.get(requirement.buildingId) ?? 0,
      }),
    ),
  }
}

/**
 * The snapshot form of a stored factory job. A stored state never holds a `pending` job
 * (`assertStationState`), so meeting one here is a bug.
 *
 * @param job A job of a saved station.
 * @returns The job in snapshot form.
 * @throws Error for a `pending` job.
 */
function toFactoryJobSnapshot(job: FactoryJob): StationFactoryJob {
  if (job.status === 'pending') {
    throw new Error('a saved station holds a factory job that has not been through the start pass')
  }
  const cycle = job.status === 'running' ? job.cycle : null
  return {
    blueprint_id: job.blueprintId,
    status: job.status,
    blocked_reason: job.status === 'blocked' ? job.blockedReason : null,
    target_cycles: job.targetCycles,
    cycles_completed: job.cyclesCompleted,
    cycle_started_at: cycle ? new Date(cycle.startedAt).toISOString() : null,
    cycle_finish_at: cycle ? new Date(cycle.startedAt + cycle.durationMs).toISOString() : null,
  }
}

/**
 * Builds the HTTP station snapshot (`GET /v1/station` and the command responses) from the station
 * aggregate. Inventory lines are sorted by resource key in code unit order, and buildings keep the
 * ascending slot order of the aggregate. A building is `constructing` (at level 0) or `upgrading`
 * with its `upgrade_finish_at` while its construction or upgrade runs, and `idle` with `null`
 * otherwise. A factory building shows its job, with the cycle in progress while it runs. The rig
 * capacity is the mining docks' rig slots at their level, and 0 without built docks; the docks'
 * mining rate is the rig's speed times the docks' rate multiplier at their level, the rate of a
 * launch before the asteroid's yield multiplier, and `null` without built docks. Each
 * buildable building carries the cost, duration and unmet prerequisites of its construction;
 * whether the station holds the cost and whether its construction queue is free are read from the
 * inventory and the building statuses of the same snapshot.
 *
 * @param state The station.
 * @param context The values the snapshot shows that are not part of the aggregate.
 * @returns The snapshot, with its keys in the order the API sent before the aggregate existed
 *   (`routes/station-snapshot.test.ts` pins the bytes of the response).
 */
export function toStationSnapshot(
  state: StationState,
  context: StationSnapshotContext,
): StationSnapshotResponse {
  const miningDocks = miningDocksCapacity(state, context.miningDockRig)
  const builtTypes = new Set(state.buildings.map((building) => building.buildingType))
  const levels = stationBuildingLevels(state)

  return {
    id: state.id,
    x: state.position.x,
    y: state.position.y,
    inventory: [...state.inventory]
      .sort(([a], [b]) => compareCodeUnits(a, b))
      .map(([resourceKey, amount]) => ({ resource_key: resourceKey, amount })),
    buildings: state.buildings.map((building) => ({
      id: building.id,
      building_type: building.buildingType,
      level: building.level,
      status: stationBuildingStatus(building),
      upgrade_finish_at: building.upgrade
        ? new Date(building.upgrade.finishAt).toISOString()
        : null,
      slot_index: building.slotIndex,
      factory_job: building.job === null ? null : toFactoryJobSnapshot(building.job),
    })),
    mining_rig_capacity: miningDocks?.rigSlots ?? 0,
    docks_mining_rate_units_per_min: miningDocks
      ? miningRateUnitsPerMin({
          rigSpeedUnitsPerMin: context.miningDockRig.miningSpeedUnitsPerMin,
          docksRateMultiplier: miningDocks.rateMultiplier,
          yieldMultiplier: 1,
        })
      : null,
    active_mining_operations: [...context.activeMiningOperations],
    buildable_buildings: context.buildableBuildings
      .filter((building) => !builtTypes.has(building.id))
      .map((building) => toBuildableBuilding(building, levels)),
  }
}
