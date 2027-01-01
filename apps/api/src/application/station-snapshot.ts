import { toStationPlace } from './station-place.js'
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
  driftAbility,
  factoryLevelGate,
  launchedCraft,
  isVip,
  maxActiveFreighters,
  miningDocksCapacity,
  miningRateUnitsPerMin,
  plannedBuildingLevels,
  stationBuildingLevels,
  stationBuildSpeed,
  stationBuildingStatus,
  stationStatus,
  stationTier,
  stationTradeDockLevel,
  unmetLevelPrerequisites,
  waitingTripLimit,
  type BuildingConstruction,
  type BuildingLevels,
  type FactoryJob,
  type MiningDocksRules,
  type ParkingDistances,
  type SlowdownReason,
  type StationBuildingState,
  type StationRules,
  type StationState,
  type StationStatus,
  type TradeDockRules,
} from '@beltwork/domain'

export type BuildableBuildingDefinition = BuildingConstruction & {
  readonly id: string
  readonly name: string
}

export type StationSnapshotContext = {
  /** In the order the snapshot lists them, the types the station already has included. */
  buildableBuildings: readonly BuildableBuildingDefinition[]
  /** Every type of the catalog, enabled or not. */
  buildingDefinitions: ReadonlyMap<string, BuildingConstruction>
  miningDockRig: MiningDocksRules
  tradeDock: TradeDockRules
  /**
   * Rows read after the settle saved them, with the asteroid position and the player's scan, which
   * the aggregate does not hold.
   */
  activeMiningOperations: readonly ActiveMiningOperation[]
  /** As the settle computed it. */
  nextChangeAt: number | null
  stationRules: StationRules
  parkingDistances: ParkingDistances
  /** By ascending `min_total_levels`. */
  stationTiers: readonly { tier: number; name: string; min_total_levels: number }[]
}

function toVisualTier(
  state: StationState,
  tiers: StationSnapshotContext['stationTiers'],
): StationSnapshotResponse['tier'] {
  const tier = stationTier(state.buildings, tiers)
  const index = tiers.findIndex((entry) => entry.tier === tier)
  const next = tiers[index + 1]
  return {
    tier,
    name: tiers[index]?.name ?? `Tier ${String(tier)}`,
    total_levels: state.buildings.reduce((total, { level }) => total + level, 0),
    min_total_levels: tiers[index]?.min_total_levels ?? 0,
    next: next === undefined ? null : { name: next.name, min_total_levels: next.min_total_levels },
  }
}

/** By UTF-16 code units, like PostgreSQL's `C` collation. */
function compareCodeUnits(a: string, b: string): number {
  if (a < b) {
    return -1
  }
  return a > b ? 1 : 0
}

function toConstructionLevel(
  building: BuildingConstruction,
  level: number,
  levels: BuildingLevels,
  speed: number,
): Pick<BuildingNextLevel, 'cost' | 'duration_sec' | 'unmet_prerequisites'> {
  return {
    cost: Object.entries(constructionCost(building, level)).map(([resourceKey, amount]) => ({
      resource_key: resourceKey,
      amount,
    })),
    duration_sec: constructionDurationMs(building, level, speed) / 1000,
    unmet_prerequisites: unmetLevelPrerequisites(building, level, levels).map((requirement) => ({
      building_type: requirement.buildingId,
      level: requirement.level,
      current_level: levels.get(requirement.buildingId) ?? 0,
    })),
  }
}

function toBuildableBuilding(
  building: BuildableBuildingDefinition,
  levels: BuildingLevels,
  buildSpeed: number,
): BuildableBuilding {
  return {
    id: building.id,
    name: building.name,
    ...toConstructionLevel(building, 1, levels, buildSpeed),
  }
}

/** For a factory, it carries the life support gate that refuses the level. */
function toNextLevel(
  building: StationBuildingState,
  definition: BuildingConstruction | undefined,
  levels: BuildingLevels,
  buildSpeed: number,
  rules: StationRules,
): BuildingNextLevel | null {
  const levelBefore = levels.get(building.buildingType) ?? building.level
  const level = levelBefore + 1
  if (definition === undefined || level > definition.max_level) {
    return null
  }
  const gate = factoryLevelGate(building.buildingType, levels, rules)
  return {
    level,
    ...toConstructionLevel(definition, level, levels, buildSpeed),
    effects: buildingLevelEffects(building.buildingType, levelBefore, level, rules),
    life_support_gate: gate !== undefined && level > gate ? { allowed_level: gate } : null,
  }
}

function toStationBuilding(
  building: StationBuildingState,
  context: StationSnapshotContext,
  levels: BuildingLevels,
  buildSpeed: number,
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
      buildSpeed,
      context.stationRules,
    ),
  }
}

/**
 * A stored state never holds a `pending` job, so meeting one is a bug. A `completed` job starts no
 * cycle, so it has no slowdown reason.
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

/** `isoDateTimeSchema` refuses a year of more than four digits. */
const LAST_ISO_INSTANT_MS = Date.UTC(9999, 11, 31, 23, 59, 59, 999)

/**
 * `null` too for an instant after {@link LAST_ISO_INSTANT_MS}, which a station that holds billions
 * of units of a burned resource reaches.
 */
function toContractInstant(at: number | null): string | null {
  return at === null || at > LAST_ISO_INSTANT_MS ? null : new Date(at).toISOString()
}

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

function toDrift(
  state: StationState,
  { stationRules, parkingDistances }: StationSnapshotContext,
): StationSnapshotResponse['drift'] {
  const ability = driftAbility(state, stationRules)
  return (
    ability && {
      speed_units_per_hour: ability.speedUnitsPerHour,
      reach_units: ability.reachUnits,
      consumes: ability.consumption.map(({ resourceKey, millionthsPerMs }) => ({
        resource_key: resourceKey,
        rate_millionths_per_ms: millionthsPerMs,
      })),
      min_border_distance: parkingDistances.minBorderDistance,
      min_hub_distance: parkingDistances.minHubDistance,
      min_station_distance: parkingDistances.minStationDistance,
    }
  )
}

/** What waits, and how much may wait at once. */
function toQueues(
  state: StationState,
  vip: boolean,
  rules: StationRules,
): Pick<StationSnapshotResponse, 'construction_queue' | 'mining_queue'> {
  return {
    construction_queue: {
      capacity: vip ? rules.queue.waitingBuilds : 0,
      jobs: state.waitingBuilds.map((job, index) => ({
        id: job.id,
        position: index + 1,
        building_id: job.buildingId,
        building_type: job.buildingType,
        slot_index: job.slotIndex,
        level: job.level,
      })),
    },
    mining_queue: {
      capacity: vip ? waitingTripLimit(state, rules) : 0,
      trips: state.waitingTrips.map((trip, index) => ({
        id: trip.id,
        position: index + 1,
        asteroid_id: trip.asteroidId,
      })),
    },
  }
}

/**
 * The body of `GET /v1/station` and of the command responses. Inventory lines are sorted by
 * resource key in code unit order.
 */
export function toStationSnapshot(
  state: StationState,
  context: StationSnapshotContext,
): StationSnapshotResponse {
  const miningDocks = miningDocksCapacity(state, context.miningDockRig)
  const tradeDockLevel = stationTradeDockLevel(state, context.tradeDock)
  const vip = isVip(state, state.lastSimulatedAt)
  const buildSpeed = stationBuildSpeed(state, state.lastSimulatedAt, context.stationRules.vip)
  // An order that joins the queue starts from the levels that the jobs before it leave.
  const levels =
    vip || state.waitingBuilds.length > 0
      ? plannedBuildingLevels(state)
      : stationBuildingLevels(state)
  const takenTypes = new Set(
    [...state.buildings, ...state.waitingBuilds].map(({ buildingType }) => buildingType),
  )
  const status = stationStatus(state, context.stationRules)

  return {
    id: state.id,
    ...toStationPlace(state),
    inventory: [...state.inventory]
      .sort(([a], [b]) => compareCodeUnits(a, b))
      .map(([resourceKey, amount]) => ({ resource_key: resourceKey, amount })),
    buildings: state.buildings.map((building) =>
      toStationBuilding(building, context, levels, buildSpeed, status.slowdownReason),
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
          cargo_units: miningDocks.cargoUnits,
          move_speed_units_per_min: launchedCraft(
            context.miningDockRig,
            state,
            state.lastSimulatedAt,
            context.stationRules.vip,
          ).moveSpeedUnitsPerMin,
        }
      : null,
    freighter_capacity:
      tradeDockLevel === 0 ? 0 : maxActiveFreighters(context.tradeDock, tradeDockLevel),
    drift: toDrift(state, context),
    active_mining_operations: [...context.activeMiningOperations],
    buildable_buildings: context.buildableBuildings
      .filter((building) => !takenTypes.has(building.id))
      .map((building) => toBuildableBuilding(building, levels, buildSpeed)),
    ...toQueues(state, vip, context.stationRules),
    status: toStationStatus(status),
    next_change_at: toContractInstant(context.nextChangeAt),
    tier: toVisualTier(state, context.stationTiers),
  }
}
