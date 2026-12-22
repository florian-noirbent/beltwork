import type {
  ActiveMiningOperation,
  BuildableBuilding,
  BuildingNextLevel,
  StationBuilding,
  StationFactoryJob,
  StationSnapshotResponse,
  StationStatus as StationStatusResponse,
} from '@beltwork/contracts'
import {
  buildingLevelEffects,
  constructionCost,
  constructionDurationMs,
  factoryLevelGate,
  miningRateUnitsPerMin,
  stationBuildingLevels,
  stationBuildingStatus,
  stationStatus,
  stationTier,
  unmetPrerequisites,
  type BuildingConstruction,
  type BuildingLevels,
  type FactoryJob,
  type SlowdownReason,
  type StationBuildingState,
  type StationRules,
  type StationState,
  type StationStatus,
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
  /**
   * The cap, prerequisites, cost and time of every building type of the catalog, enabled or not,
   * by building id: the next level of each placed building is read from them.
   */
  buildingDefinitions: ReadonlyMap<string, BuildingConstruction>
  /**
   * Rig settings of the mining docks, for the rig capacity, the docks' mining rate and the rig the
   * snapshot shows.
   */
  miningDockRig: Pick<
    MiningDockRigConfig,
    | 'rigSlotScaling'
    | 'miningRateScaling'
    | 'miningSpeedUnitsPerMin'
    | 'cargoUnits'
    | 'moveSpeedUnitsPerMin'
  >
  /**
   * The station's mining operations that have not completed, in the order the snapshot lists
   * them. They are part of the aggregate since roadmap item `P5-09`; the snapshot takes them as
   * rows read after the settle saved them, with the asteroid position and the player's scan,
   * which the aggregate does not hold.
   */
  activeMiningOperations: readonly ActiveMiningOperation[]
  /**
   * The instant at which the station next changes without a command, as the settle computed it
   * (`SettledStation.nextChangeAt`), or `null`.
   */
  nextChangeAt: number | null
  /**
   * The rules of the station simulation, for the status figures, the effects of each next level,
   * the life support gate and the slowdown reason of the factory jobs.
   */
  stationRules: StationRules
  /**
   * The visual tiers of a station (`station_tiers` of `buildings.json`), by ascending
   * `min_total_levels`, for the snapshot's `tier`.
   */
  stationTiers: readonly { tier: number; name: string; min_total_levels: number }[]
}

/**
 * @param state The station.
 * @param tiers The visual tiers of the config.
 * @returns The station's visual tier from the sum of its built levels, with its name.
 */
function toVisualTier(
  state: StationState,
  tiers: StationSnapshotContext['stationTiers'],
): StationSnapshotResponse['tier'] {
  const tier = stationTier(state.buildings, tiers)
  return {
    tier,
    name: tiers.find((entry) => entry.tier === tier)?.name ?? `Tier ${String(tier)}`,
  }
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
 * What reaching a level of a building takes on a station: its cost and duration
 * (`constructionCost`, `constructionDurationMs`) and the prerequisites the station does not meet.
 *
 * @param building The building's definition.
 * @param level The level, a whole number of at least 1.
 * @param levels Built levels of the station's buildings.
 * @returns The fields that a buildable entry and a next level share.
 */
function toConstructionLevel(
  building: BuildingConstruction,
  level: number,
  levels: BuildingLevels,
): Pick<BuildingNextLevel, 'cost' | 'duration_sec' | 'unmet_prerequisites'> {
  return {
    cost: Object.entries(constructionCost(building, level)).map(([resourceKey, amount]) => ({
      resource_key: resourceKey,
      amount,
    })),
    duration_sec: constructionDurationMs(building, level) / 1000,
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
 * What constructing a building takes on a station: level 1 ({@link toConstructionLevel}).
 *
 * @param building The building's definition.
 * @param levels Built levels of the station's buildings.
 * @returns The buildable entry of the snapshot.
 */
function toBuildableBuilding(
  building: BuildableBuildingDefinition,
  levels: BuildingLevels,
): BuildableBuilding {
  return { id: building.id, name: building.name, ...toConstructionLevel(building, 1, levels) }
}

/**
 * The level after a placed building's current one, with what reaching it takes
 * ({@link toConstructionLevel}), the constraint stats it changes (`buildingLevelEffects`) and, for
 * a factory whose next level is above the level that life support allows (`factoryLevelGate`),
 * that gate.
 *
 * @param building A building of the station.
 * @param definition Its type's definition, or `undefined` when the catalog no longer has it.
 * @param levels Built levels of the station's buildings.
 * @param rules The station rules.
 * @returns The next level, or `null` at the building's `max_level` or without a definition.
 */
function toNextLevel(
  building: StationBuildingState,
  definition: BuildingConstruction | undefined,
  levels: BuildingLevels,
  rules: StationRules,
): BuildingNextLevel | null {
  const level = building.level + 1
  if (definition === undefined || level > definition.max_level) {
    return null
  }
  const gate = factoryLevelGate(building.buildingType, levels, rules)
  return {
    level,
    ...toConstructionLevel(definition, level, levels),
    effects: buildingLevelEffects(building.buildingType, building.level, level, rules),
    life_support_gate: gate !== undefined && level > gate ? { allowed_level: gate } : null,
  }
}

/**
 * The snapshot form of a placed building.
 *
 * @param building A building of the station.
 * @param context The snapshot context, for the building definitions and the station rules.
 * @param levels Built levels of the station's buildings.
 * @param slowdownReason The station's slowdown reason, which its factory job carries.
 * @returns The building entry of the snapshot.
 */
function toStationBuilding(
  building: StationBuildingState,
  context: StationSnapshotContext,
  levels: BuildingLevels,
  slowdownReason: SlowdownReason | null,
): StationBuilding {
  const { upgrade } = building
  return {
    id: building.id,
    building_type: building.buildingType,
    level: building.level,
    status: stationBuildingStatus(building),
    upgrade_started_at: upgrade ? new Date(upgrade.startedAt).toISOString() : null,
    upgrade_finish_at: upgrade ? new Date(upgrade.finishAt).toISOString() : null,
    slot_index: building.slotIndex,
    factory_job: building.job === null ? null : toFactoryJobSnapshot(building.job, slowdownReason),
    next_level: toNextLevel(
      building,
      context.buildingDefinitions.get(building.buildingType),
      levels,
      context.stationRules,
    ),
  }
}

/**
 * The snapshot form of a stored factory job. A stored state never holds a `pending` job
 * (`assertStationState`), so meeting one here is a bug. A `running` or `blocked` job carries the
 * station's slowdown reason, the reason of the factor its next cycle starts at; a `completed` job
 * starts no cycle and carries none.
 *
 * @param job A job of a saved station.
 * @param slowdownReason The station's slowdown reason (`stationSlowdownReason`).
 * @returns The job in snapshot form.
 * @throws Error for a `pending` job.
 */
function toFactoryJobSnapshot(
  job: FactoryJob,
  slowdownReason: SlowdownReason | null,
): StationFactoryJob {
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
    slowdown_reason: job.status === 'completed' ? null : slowdownReason,
  }
}

/**
 * The last instant that a timestamp of the contracts can name, `9999-12-31T23:59:59.999Z`: a later
 * one has a year of more than four digits, which `isoDateTimeSchema` refuses, and one past the
 * range of `Date` has no ISO form at all.
 */
const LAST_ISO_INSTANT_MS = Date.UTC(9999, 11, 31, 23, 59, 59, 999)

/**
 * An instant of the domain as a timestamp of the contracts, or `null` when it has none or when it
 * is after {@link LAST_ISO_INSTANT_MS}. A station that holds billions of units of a burned
 * resource reaches such an instant: the `dry_at` of that resource, and the `next_change_at` of a
 * station whose next change is that dry instant.
 *
 * @param at The instant of the domain, in milliseconds since the epoch, or `null`.
 * @returns The timestamp, or `null`.
 */
function toContractInstant(at: number | null): string | null {
  return at === null || at > LAST_ISO_INSTANT_MS ? null : new Date(at).toISOString()
}

/**
 * The snapshot form of the station status (`stationStatus`).
 *
 * @param status The status of the settled station.
 * @returns The `status` of the snapshot.
 */
function toStationStatus(status: StationStatus): StationStatusResponse {
  const { efficiency } = status
  return {
    power: {
      generation_w: efficiency.power.generationW,
      demand_w: efficiency.power.demandW,
      factor_permille: efficiency.powerPermille,
    },
    heat: {
      production_mhps: efficiency.heat.productionMhps,
      dissipation_mhps: efficiency.heat.dissipationMhps,
      factor_permille: efficiency.heatPermille,
    },
    storage: {
      used_cm3: status.storage.useCm3,
      capacity_cm3: status.storage.capacityCm3,
      over_capacity: status.storage.overCapacity,
    },
    burned_resources: status.burned.map((resource) => ({
      resource_key: resource.resourceKey,
      rate_millionths_per_ms: resource.millionthsPerMs,
      dry: resource.dry,
      dry_at: toContractInstant(resource.dryAt),
    })),
    life_support_dry: efficiency.lifeSupportDry,
    efficiency_permille: efficiency.stationPermille,
    slowdown_reason: status.slowdownReason,
    allowed_factory_level: status.allowedFactoryLevel,
  }
}

/**
 * Builds the HTTP station snapshot (`GET /v1/station` and the command responses) from the station
 * aggregate. Inventory lines are sorted by resource key in code unit order, and buildings keep the
 * ascending slot order of the aggregate. A building is `constructing` (at level 0) or `upgrading`
 * with its `upgrade_started_at` and `upgrade_finish_at` while its construction or upgrade runs,
 * and `idle` with `null` otherwise, and carries the cost, duration and unmet prerequisites of its
 * next level, `null` at its `max_level`. A factory building shows its job, with the cycle in
 * progress while it runs. The rig capacity is the mining docks' rig slots at their level, and 0
 * without built docks; the docks' mining rate is the rig's speed times the docks' rate multiplier
 * at their level, the rate of a launch before the asteroid's yield multiplier, and `null` without
 * built docks. Each buildable building carries the cost, duration and unmet prerequisites of its
 * construction. Whether the station holds a cost and whether its construction queue is free are
 * read from the inventory and the building statuses of the same snapshot. A next level also
 * carries the constraint stats it changes and, for a factory, the life support gate that refuses
 * it. The `status` holds the constraint figures of ADR-0007 at the station's instant
 * (`stationStatus`), and every factory job that is not completed carries its slowdown reason.
 * The snapshot ends with the instant of the station's next change, at which a client refreshes
 * what it shows, or `null` when there is none or when it is past the year 9999.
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
  const status = stationStatus(state, context.stationRules)

  return {
    id: state.id,
    x: state.position.x,
    y: state.position.y,
    inventory: [...state.inventory]
      .sort(([a], [b]) => compareCodeUnits(a, b))
      .map(([resourceKey, amount]) => ({ resource_key: resourceKey, amount })),
    buildings: state.buildings.map((building) =>
      toStationBuilding(building, context, levels, status.slowdownReason),
    ),
    mining_rig_capacity: miningDocks?.rigSlots ?? 0,
    docks_mining_rate_units_per_min: miningDocks
      ? miningRateUnitsPerMin({
          rigSpeedUnitsPerMin: context.miningDockRig.miningSpeedUnitsPerMin,
          docksRateMultiplier: miningDocks.rateMultiplier,
          yieldMultiplier: 1,
        })
      : null,
    mining_rig: miningDocks
      ? {
          cargo_units: context.miningDockRig.cargoUnits,
          move_speed_units_per_min: context.miningDockRig.moveSpeedUnitsPerMin,
        }
      : null,
    active_mining_operations: [...context.activeMiningOperations],
    buildable_buildings: context.buildableBuildings
      .filter((building) => !builtTypes.has(building.id))
      .map((building) => toBuildableBuilding(building, levels)),
    status: toStationStatus(status),
    next_change_at: toContractInstant(context.nextChangeAt),
    tier: toVisualTier(state, context.stationTiers),
  }
}
