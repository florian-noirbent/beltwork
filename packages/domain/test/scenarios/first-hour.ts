import type {
  DeepReadonly,
  GameConfig,
  LevelScaling,
  SteppedLevelScaling,
} from '@beltwork/game-config'
import {
  assertStationState,
  buildStationBuilding,
  burnedResources,
  findBuiltStationBuilding,
  findStationBuilding,
  isLaunchUnderpowered,
  isStationOverCapacity,
  launchMiningOperation,
  miningRateMultiplierForLevel,
  miningRigCapacityForLevel,
  miningRigCargoForLevel,
  nextChangeAt,
  scannerRulesFromCatalog,
  scanRefusal,
  simulateStation,
  stationScanArea,
  stationBuildingLevels,
  hasRigAtAsteroid,
  stationRigsAway,
  stationRulesFromCatalog,
  toQuantity,
  unmetPrerequisites,
  withMiningOperation,
  type MiningLaunchRefusal,
  type MiningLaunchResult,
  type MiningLaunchTarget,
  type MiningRig,
  type ScannerRules,
  type StationRules,
  type StationState,
} from '../../src/index.js'

/**
 * The first-hour scenario: a new player who plays sensibly, scripted on the station rules with the
 * repository's config. At every instant the station changes, the player:
 *
 * 1. builds the next building of its plan (`buildPlan`) as soon as the station can pay for it and
 *    its queue is free;
 * 2. scans the asteroids it mines and sends every free rig to one of its own. An asteroid out of the scanner's
 *    range shows as launches refused with `scan_required`.
 *
 * The player does not trade and does not upgrade: the scenario measures how soon the plan completes
 * with mining alone.
 */

/**
 * The refinery is the first factory. Its prerequisites include the radiators, since a factory
 * without them runs at the efficiency floor (ADR-0007, example 1, row e).
 */
export const FIRST_SESSION_TARGETS: readonly string[] = ['refinery', 'trade_dock']

/** 2026-01-01T00:00:00Z. Any value works. */
export const SCENARIO_START_MS = 1_767_225_600_000

/**
 * At the distance a player can expect to the nearest one of the most frequent template. When it is
 * emptied the player moves on to a fresh one at the same distance: the first hour empties a few at
 * most.
 */
export interface ScenarioAsteroid {
  readonly templateId: string
  /** From the station, in map units. */
  readonly distance: number
  /** `depletion_units`. */
  readonly units: number
  /** It scales the mining rate. */
  readonly yieldMultiplier: number
}

/** For the scenario's report. */
type ScenarioAction =
  | { readonly kind: 'build'; readonly at: number; readonly buildingType: string }
  | { readonly kind: 'launch'; readonly at: number; readonly units: number }

export interface ScenarioResult {
  /** `null` when a target is not built within the horizon. */
  readonly targetBuiltAfterMs: number | null
  /** By building id. A building that was not built within the horizon is missing. */
  readonly builtAfterMs: ReadonlyMap<string, number>
  /** In time order. */
  readonly actions: readonly ScenarioAction[]
  /** By code, for a report that explains a slow run. */
  readonly refusedLaunches: readonly MiningLaunchRefusal['code'][]
  /** The first station change at which a resource that the station burns was dry, or `null`. */
  readonly firstDryAfterMs: number | null
  readonly station: StationState
}

interface ScenarioOptions {
  readonly targets: readonly string[]
  readonly horizonMs: number
}

/** With the scalings of its rig slots, mining rate and rig cargo. */
function scenarioRigDock(config: DeepReadonly<GameConfig>): {
  readonly buildingType: string
  readonly rig: Omit<MiningRig, 'cargoUnits'>
  readonly slotScaling: DeepReadonly<SteppedLevelScaling>
  readonly rateScaling: DeepReadonly<LevelScaling>
  readonly cargoScaling: DeepReadonly<LevelScaling>
} {
  const docks = config.buildings.buildings.find((building) => building.operational_rules?.rig)
  const rig = docks?.operational_rules?.rig
  const slotStat = config.asteroids.mining_rules.rig_slot_stat
  const rateStat = config.asteroids.mining_rules.mining_rate_stat
  const cargoStat = config.asteroids.mining_rules.rig_cargo_stat
  const slotScaling = docks?.level_scaling.find((scaling) => scaling.stat === slotStat)
  const rateScaling = docks?.level_scaling.find((scaling) => scaling.stat === rateStat)
  const cargoScaling = docks?.level_scaling.find((scaling) => scaling.stat === cargoStat)
  if (
    !docks ||
    !rig ||
    !slotScaling ||
    !('per_level_add_every_n_levels' in slotScaling) ||
    !rateScaling ||
    !cargoScaling
  ) {
    throw new Error(
      'the config has no rig dock with a stepped rig slot stat, a rate stat and a cargo stat',
    )
  }
  return {
    buildingType: docks.id,
    rig: {
      moveSpeedUnitsPerMin: rig.move_speed_units_per_min,
      miningSpeedUnitsPerMin: rig.mining_speed_units_per_min,
    },
    slotScaling,
    rateScaling,
    cargoScaling,
  }
}

export interface ScenarioRules {
  readonly docks: ReturnType<typeof scenarioRigDock>
  readonly station: StationRules
  readonly scanner: ScannerRules
}

export function scenarioRules(config: DeepReadonly<GameConfig>): ScenarioRules {
  return {
    docks: scenarioRigDock(config),
    station: stationRulesFromCatalog({ config }),
    scanner: scannerRulesFromCatalog({ config }),
  }
}

/** The station scans the asteroid first, as the mining command requires. */
export function launchRig(
  rules: ScenarioRules,
  station: StationState,
  asteroid: MiningLaunchTarget,
  at: number,
  id: string,
): MiningLaunchResult {
  const scanned = scanRefusal(stationScanArea(station, rules.scanner), asteroid.position) === null
  return launchMiningOperation({
    id,
    at,
    rig: { ...rules.docks.rig, cargoUnits: rigCargoUnits(station, rules.docks) },
    rigSlots: rigSlots(station, rules.docks),
    docksRateMultiplier: docksRateMultiplier(station, rules.docks),
    activeOperations: stationRigsAway(station),
    stationPosition: station.position,
    asteroid,
    estimatedAsteroidRemainingUnits: scanned ? asteroid.remainingUnits : null,
    stationRigAtAsteroid: hasRigAtAsteroid(station, asteroid.id),
    stationOverCapacity: isStationOverCapacity(station, rules.station),
    launchUnderpowered: isLaunchUnderpowered(station, rules.station),
  })
}

/**
 * ADR-0007, section 6: the reactor then gives only its baseline and life support holds the
 * factories at the floor.
 */
export function isStationDry(station: StationState, rules: StationRules): boolean {
  return burnedResources(station, rules).some((resource) => resource.dry)
}

/** The template with the largest `spawn_weight`, at the expected distance to the nearest one. */
export function sensibleAsteroid(config: DeepReadonly<GameConfig>): ScenarioAsteroid {
  const [template] = [...config.asteroids.asteroid_templates].sort(
    (left, right) => right.spawn_weight - left.spawn_weight,
  )
  if (!template) {
    throw new Error('the config has no asteroid template')
  }
  return nearestAsteroidOf(config, template.id)
}

/**
 * The belt spreads its `target_non_depleted_asteroids` over the world, each of the template with
 * probability `spawn_weight / total weight`. For points spread at random with density `λ` per
 * square map unit, the expected distance to the nearest one is `1 / (2 √λ)`. Placement keeps it at
 * least `min_station_to_asteroid_distance`.
 */
export function nearestAsteroidOf(
  config: DeepReadonly<GameConfig>,
  templateId: string,
): ScenarioAsteroid {
  const templates = config.asteroids.asteroid_templates
  const totalWeight = templates.reduce((sum, template) => sum + template.spawn_weight, 0)
  const template = templates.find((candidate) => candidate.id === templateId)
  if (!template) {
    throw new Error(`the config has no asteroid template ${templateId}`)
  }
  const bounds = config.map.world_bounds
  const area = (bounds.max_x - bounds.min_x) * (bounds.max_y - bounds.min_y)
  const count = config.map.asteroid_spawn_rules.target_non_depleted_asteroids
  const density = (count * template.spawn_weight) / totalWeight / area
  const expectedNearest = 1 / (2 * Math.sqrt(density))
  return {
    templateId: template.id,
    distance: Math.max(
      config.map.spawn_constraints.min_station_to_asteroid_distance,
      Math.round(expectedNearest),
    ),
    units: template.depletion_units,
    yieldMultiplier: template.yield_multiplier,
  }
}

/** As `createStationForPlayer` creates it, at the origin of the map. */
export function newScenarioStation(config: DeepReadonly<GameConfig>): StationState {
  const { newStation } = config
  const station: StationState = {
    id: 'scenario-station',
    playerId: 'scenario-player',
    position: { x: 0, y: 0 },
    course: null,
    lastSimulatedAt: SCENARIO_START_MS,
    buildings: newStation.startup_buildings
      .map((startup) => ({
        id: `startup-${startup.building_id}`,
        buildingType: startup.building_id,
        slotIndex: startup.slot_index,
        level: startup.level,
        upgrade: null,
        job: null,
      }))
      .sort((left, right) => left.slotIndex - right.slotIndex),
    inventory: new Map(
      newStation.startup_resources.map((line) => [line.resource_key, toQuantity(line.amount)]),
    ),
    tradeTrips: [],
    walletCredits: newStation.starting_credits,
    transitCredits: 0,
    vipUntil: null,
    waitingBuilds: [],
    waitingTrips: [],
    incomingCrates: [],
    asteroids: new Map(),
    consumptionRemainders: new Map(),
    miningOperations: [],
    conditions: [],
  }
  assertStationState(station)
  return station
}

/**
 * For each target in turn, every building it requires that the station lacks, prerequisites first.
 * Only level 1 prerequisites are supported: the scenario does not upgrade.
 */
export function buildPlan(
  config: DeepReadonly<GameConfig>,
  station: StationState,
  targets: readonly string[],
): string[] {
  const plan: string[] = []
  const visit = (buildingType: string): void => {
    if (plan.includes(buildingType) || findStationBuilding(station, buildingType)) {
      return
    }
    const definition = config.buildings.buildings.find((building) => building.id === buildingType)
    if (!definition) {
      throw new Error(`unknown building ${buildingType}`)
    }
    const levels = stationBuildingLevels(station)
    for (const requirement of unmetPrerequisites(
      definition.unlock_prereqs.buildings_required,
      levels,
    )) {
      if (requirement.level > 1) {
        throw new Error(
          `${buildingType} requires ${requirement.buildingId} level ${requirement.level}: the scenario does not upgrade`,
        )
      }
      visit(requirement.buildingId)
    }
    plan.push(buildingType)
  }
  targets.forEach(visit)
  return plan
}

/** Until every target building is built or the horizon passes. */
export function playFirstHour(
  config: DeepReadonly<GameConfig>,
  options: ScenarioOptions,
): ScenarioResult {
  const rules = scenarioRules(config)
  const target = sensibleAsteroid(config)
  const end = SCENARIO_START_MS + options.horizonMs

  let station = newScenarioStation(config)
  const plan = buildPlan(config, station, options.targets)
  const builtAfterMs = new Map<string, number>()
  const actions: ScenarioAction[] = []
  const refusedLaunches: MiningLaunchRefusal['code'][] = []
  let asteroidCount = 1
  let asteroid = freshAsteroid(target, asteroidCount)
  let launchCount = 0
  let firstDryAfterMs: number | null = null

  for (;;) {
    const at = station.lastSimulatedAt
    if (firstDryAfterMs === null && isStationDry(station, rules.station)) {
      firstDryAfterMs = at - SCENARIO_START_MS
    }
    for (const buildingType of plan) {
      if (!builtAfterMs.has(buildingType) && findBuiltStationBuilding(station, buildingType)) {
        builtAfterMs.set(buildingType, at - SCENARIO_START_MS)
      }
    }
    if (options.targets.every((target) => findBuiltStationBuilding(station, target))) {
      return {
        targetBuiltAfterMs: at - SCENARIO_START_MS,
        builtAfterMs,
        actions,
        refusedLaunches,
        firstDryAfterMs,
        station,
      }
    }

    const nextBuilding = plan.find((buildingType) => !findStationBuilding(station, buildingType))
    if (nextBuilding !== undefined) {
      const built = tryBuild(config, rules.station, station, at, nextBuilding)
      if (built) {
        station = built
        actions.push({ kind: 'build', at: at - SCENARIO_START_MS, buildingType: nextBuilding })
      }
    }

    for (;;) {
      if (asteroid.remainingUnits === 0 || hasRigAtAsteroid(station, asteroid.id)) {
        asteroidCount += 1
        asteroid = freshAsteroid(target, asteroidCount)
      }
      const launch = launchRig(rules, station, asteroid, at, `scenario-trip-${launchCount + 1}`)
      if (!launch.ok) {
        if (launch.refusal.code !== 'no_available_mining_rig') {
          refusedLaunches.push(launch.refusal.code)
        }
        break
      }
      launchCount += 1
      station = withMiningOperation(station, launch.transition.operation)
      const reserved = launch.transition.asteroidChange
      asteroid = { ...asteroid, remainingUnits: reserved?.remainingUnits ?? 0 }
      actions.push({
        kind: 'launch',
        at: at - SCENARIO_START_MS,
        units: launch.transition.operation.quantityTarget,
      })
    }

    const next = nextChangeAt(station, rules.station)
    if (next === null || next > end) {
      return {
        targetBuiltAfterMs: null,
        builtAfterMs,
        actions,
        refusedLaunches,
        firstDryAfterMs,
        station,
      }
    }
    if (next <= at) {
      throw new Error(`the station reports a change at ${next}, not after ${at}`)
    }
    station = simulateStation(station, at, next, rules.station).state
  }
}

/** At its distance east of the station. */
export function freshAsteroid(asteroid: ScenarioAsteroid, index: number): MiningLaunchTarget {
  return {
    id: `scenario-asteroid-${index}`,
    templateId: asteroid.templateId,
    yieldMultiplier: asteroid.yieldMultiplier,
    position: { x: asteroid.distance, y: 0 },
    remainingUnits: asteroid.units,
    isDepleted: false,
  }
}

/** 0 without a built rig dock. */
function rigSlots(
  station: StationState,
  docks: { readonly buildingType: string; readonly slotScaling: DeepReadonly<SteppedLevelScaling> },
): number {
  const built = findBuiltStationBuilding(station, docks.buildingType)
  return built ? miningRigCapacityForLevel(built.level, docks.slotScaling) : 0
}

/** 0 without a built rig dock. */
export function rigCargoUnits(
  station: StationState,
  docks: { readonly buildingType: string; readonly cargoScaling: DeepReadonly<LevelScaling> },
): number {
  const built = findBuiltStationBuilding(station, docks.buildingType)
  return built ? miningRigCargoForLevel(built.level, docks.cargoScaling) : 0
}

/** 1 without a built rig dock. */
function docksRateMultiplier(
  station: StationState,
  docks: { readonly buildingType: string; readonly rateScaling: DeepReadonly<LevelScaling> },
): number {
  const built = findBuiltStationBuilding(station, docks.buildingType)
  return built ? miningRateMultiplierForLevel(built.level, docks.rateScaling) : 1
}

/** In the first free slot, when the station accepts the order. */
function tryBuild(
  config: DeepReadonly<GameConfig>,
  rules: StationRules,
  station: StationState,
  at: number,
  buildingType: string,
): StationState | null {
  const definition = config.buildings.buildings.find((building) => building.id === buildingType)
  if (!definition) {
    throw new Error(`unknown building ${buildingType}`)
  }
  const usedSlots = new Set(station.buildings.map((building) => building.slotIndex))
  let slotIndex = 1
  while (usedSlots.has(slotIndex)) {
    slotIndex += 1
  }
  const result = buildStationBuilding(
    station,
    at,
    {
      id: `scenario-${buildingType}`,
      buildingType,
      slotIndex,
      definition,
    },
    rules,
  )
  return result.ok ? result.state : null
}
