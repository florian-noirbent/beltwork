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
 * The first-hour scenario of roadmap item `P2-07`: a new player who plays sensibly, scripted on
 * the pure station rules with the repository's config. The player starts with the station of
 * `gameconfig/new-station.json` (its startup buildings and starting kit) and, at every instant the
 * station changes, does two things in this order:
 *
 * 1. builds the next building of its plan as soon as the station can pay for it and its queue is
 *    free. The plan is each target building in turn, after every building it requires that the
 *    station lacks, prerequisites first (`buildPlan`). Roadmap item `P6-07` added the list of
 *    targets, so that one run can reach the refinery and then the Trade Dock;
 * 2. scans the asteroid it mines (`ScenarioAsteroid`) with the station's scanner, which the
 *    starter station has, and sends every free rig to it. A launch needs a scan, and a scan needs
 *    the asteroid within the scanner's range (decision D18, roadmap item `P5-03`), so an asteroid
 *    out of range shows as refused launches with `scan_required`.
 *
 * Time then runs to the station's next change (`nextChangeAt`) with `simulateStation`, which flies
 * and empties the rigs, completes the constructions and burns the water, exactly as a settle does.
 * Mining income is therefore the round trips of the mining state machine (`P5-01`), with the
 * duration, capacity and cargo split functions of `P1-02` that it calls. Each launch stores its
 * mining rate (`P5-02`): the rig's speed times the docks' rate multiplier at their level times the
 * asteroid's yield multiplier (`miningRateUnitsPerMin`), and the mining phase lasts as that rate
 * gives. The scenario does not
 * trade and does not upgrade: it measures how soon the plan completes with mining alone. It also
 * records the first instant at which the station has run dry of a resource it burns (roadmap item
 * `P4-08`), so that a test can check that this play keeps the reactor fed.
 */

/**
 * The buildings a new player aims for in the first session: the refinery, then the Trade Dock. The
 * refinery is the first factory, and the Trade Dock is reached in the first session (roadmap
 * decision D22, item `P6-07`). The starter station of D14 has no radiators, and a factory without
 * them runs at the efficiency floor (ADR-0007, example 1, row e). The constraint pass (`P4-08`)
 * made radiators one of the first steps, and the balancing pass (`P7-12`) made them a prerequisite
 * of the refinery, so the plan (`buildPlan`) builds life support and the radiators before it and
 * no refinery ever starts at the floor: the radiators at level 1 cool one running factory
 * (`constraints.test.ts`).
 */
export const FIRST_SESSION_TARGETS: readonly string[] = ['refinery', 'trade_dock']

/**
 * The instant the scenario starts at, in milliseconds since the Unix epoch (2026-01-01T00:00:00Z).
 * Any value works.
 */
export const SCENARIO_START_MS = 1_767_225_600_000

/**
 * The asteroid the player mines: one of the most frequent template of `asteroids.json`, at the
 * distance a player can expect to its nearest one, with the template's full units. When it is
 * emptied the player moves on to a fresh asteroid of the same template at the same distance: the
 * belt holds `target_non_depleted_asteroids` of them, and the first hour empties a few at most.
 */
export interface ScenarioAsteroid {
  readonly templateId: string
  /** Distance from the station, in map units. */
  readonly distance: number
  /** Units of a fresh asteroid (`depletion_units`). */
  readonly units: number
  /** The template's `yield_multiplier`, which scales the mining rate (`P5-02`). */
  readonly yieldMultiplier: number
}

/** One action of the player, for the scenario's report. */
export type ScenarioAction =
  | { readonly kind: 'build'; readonly at: number; readonly buildingType: string }
  | { readonly kind: 'launch'; readonly at: number; readonly units: number }

/** How a scenario run ended. */
export interface ScenarioResult {
  /**
   * Milliseconds from the start until every target building is built (reaches level 1), or `null`
   * when one is not built within the horizon.
   */
  readonly targetBuiltAfterMs: number | null
  /**
   * Milliseconds from the start until each building of the plan was built, by building id. A
   * building that was not built within the horizon is missing.
   */
  readonly builtAfterMs: ReadonlyMap<string, number>
  /** The player's actions, in time order. */
  readonly actions: readonly ScenarioAction[]
  /** Launches the station refused, by code, for a report that explains a slow run. */
  readonly refusedLaunches: readonly MiningLaunchRefusal['code'][]
  /**
   * Milliseconds from the start until the first station change at which a resource that the
   * station burns was dry (`burnedResources`), so its reactor gave only its baseline, or `null`
   * when that never happened within the run.
   */
  readonly firstDryAfterMs: number | null
  /** The station at the end of the run. */
  readonly station: StationState
}

/** What one scenario run plays. */
export interface ScenarioOptions {
  /** Buildings to reach, in order, such as `['refinery', 'trade_dock']`. */
  readonly targets: readonly string[]
  /** Simulated time after which the run stops, in milliseconds. */
  readonly horizonMs: number
}

/**
 * The rig of the building that has one (`operational_rules.rig`, the mining docks), with the
 * stepped scaling of its rig slot stat (`asteroids.json` `mining_rules.rig_slot_stat`) and the
 * scalings of its mining rate stat (`mining_rules.mining_rate_stat`) and of its rig cargo stat
 * (`mining_rules.rig_cargo_stat`).
 *
 * @param config The game config.
 * @returns The rig dock's id, the speeds of its rig, and its slot, rate and cargo scalings.
 * @throws Error when no building has a rig, its slot stat is not stepped or it lacks the rate
 *   or the cargo stat, which the API refuses at boot too.
 */
export function scenarioRigDock(config: DeepReadonly<GameConfig>): {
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

/** The rules the scripted player plays by, built once from the config. */
export interface ScenarioRules {
  /** The rig dock, its rig and its scalings (`scenarioRigDock`). */
  readonly docks: ReturnType<typeof scenarioRigDock>
  /** The station rules (`stationRulesFromCatalog`). */
  readonly station: StationRules
  /** The scanner rules (`scannerRulesFromCatalog`). */
  readonly scanner: ScannerRules
}

/**
 * The rules of a scenario, from the config.
 *
 * @param config The game config.
 * @returns The rig dock, the station rules and the scanner rules.
 * @throws Error when the config has no rig dock (`scenarioRigDock`).
 */
export function scenarioRules(config: DeepReadonly<GameConfig>): ScenarioRules {
  return {
    docks: scenarioRigDock(config),
    station: stationRulesFromCatalog({ config }),
    scanner: scannerRulesFromCatalog({ config }),
  }
}

/**
 * Sends a rig of the station to an asteroid, as the mining command does: the station scans the
 * asteroid first, which succeeds only within the range of its scanner (decision D18), and the
 * launch reads the station's rig slots, the docks' rate and rig cargo at their level, its storage use and its
 * power (ADR-0007, sections 8 and 10).
 *
 * @param rules The scenario's rules.
 * @param station The station, settled to `at`.
 * @param asteroid The asteroid, with the units it holds at `at`.
 * @param at The instant of the launch.
 * @param id The id of the new mining operation.
 * @returns The launch, or the refusal.
 */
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
    stationOverCapacity: isStationOverCapacity(station, rules.station),
    launchUnderpowered: isLaunchUnderpowered(station, rules.station),
  })
}

/**
 * Whether a resource that the station burns is dry (ADR-0007, section 6): its reactor then gives
 * only its baseline and its life support holds the factories at the floor.
 *
 * @param station The station.
 * @param rules The station rules.
 * @returns `true` when a burned resource is dry, `false` when every one is supplied or nothing
 *   burns.
 */
export function isStationDry(station: StationState, rules: StationRules): boolean {
  return burnedResources(station, rules).some((resource) => resource.dry)
}

/**
 * The asteroid a sensible player mines: the template with the largest `spawn_weight`, at the
 * expected distance from a point to the nearest asteroid of that template. The belt spreads its
 * `target_non_depleted_asteroids` over the world, each of the template with probability
 * `spawn_weight / total weight`. For points spread at random with density `λ` per square map unit,
 * the expected distance to the nearest one is `1 / (2 √λ)`. Placement keeps every asteroid at least
 * `min_station_to_asteroid_distance` from a station, so the distance is never below that.
 *
 * @example
 * // 200 asteroids on 10 000 x 10 000, common chondrite at weight 40 of 100:
 * // λ = 200 * 0.4 / 1e8 = 8e-7, distance = 1 / (2 √8e-7) ≈ 559 map units.
 *
 * @param config The game config.
 * @returns The asteroid.
 */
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
 * The nearest asteroid of one template that a station can expect, by the reasoning of
 * `sensibleAsteroid`: the expected distance from a point to the nearest of the belt's asteroids of
 * that template, never below `min_station_to_asteroid_distance`. A rarer template is farther away.
 * The economy harness (`P7-06`) mines every template with it.
 *
 * @param config The game config.
 * @param templateId An asteroid template of `asteroids.json`.
 * @returns The asteroid.
 * @throws Error when the config has no such template.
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

/**
 * The station of a new player at `SCENARIO_START_MS`, as `createStationForPlayer` creates it: the
 * startup buildings built and idle in their slots, the starting kit, the starting credits, and
 * nothing in flight. The station stands at the origin of the map.
 *
 * @param config The game config.
 * @returns A valid station state.
 */
export function newScenarioStation(config: DeepReadonly<GameConfig>): StationState {
  const { newStation } = config
  const station: StationState = {
    id: 'scenario-station',
    playerId: 'scenario-player',
    position: { x: 0, y: 0 },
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
    consumptionRemainders: new Map(),
    miningOperations: [],
    conditions: [],
  }
  assertStationState(station)
  return station
}

/**
 * The buildings to build, in order, to reach each target from a station: for each target in turn,
 * every building that it requires and that neither the station nor the plan so far has, each after
 * its own missing prerequisites, then the target. Only level 1 prerequisites are supported: the
 * scenario does not upgrade.
 *
 * @param config The game config.
 * @param station The station at the start.
 * @param targets Buildings to reach, in order.
 * @returns Building ids, prerequisites first, the last target last. Empty when the station has
 *   every target.
 * @throws Error for an unknown building or a prerequisite above level 1.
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

/**
 * Plays the scenario: the player of this module, on a new station, until every target building is
 * built or the horizon passes.
 *
 * @param config The game config.
 * @param options The targets and the horizon.
 * @returns How the run ended.
 */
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
      const built = tryBuild(config, station, at, nextBuilding)
      if (built) {
        station = built
        actions.push({ kind: 'build', at: at - SCENARIO_START_MS, buildingType: nextBuilding })
      }
    }

    for (;;) {
      if (asteroid.remainingUnits === 0) {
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

/**
 * A fresh asteroid of the scenario's template, at its distance east of the station.
 *
 * @param asteroid The scenario's asteroid.
 * @param index A number that makes the asteroid's id unique within a run.
 * @returns The asteroid with the template's full units.
 */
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

/** Rigs the station can have out: those of its built rig dock, 0 without one. */
function rigSlots(
  station: StationState,
  docks: { readonly buildingType: string; readonly slotScaling: DeepReadonly<SteppedLevelScaling> },
): number {
  const built = findBuiltStationBuilding(station, docks.buildingType)
  return built ? miningRigCapacityForLevel(built.level, docks.slotScaling) : 0
}

/** The units a rig of the station's built rig dock carries home at most, 0 without one. */
export function rigCargoUnits(
  station: StationState,
  docks: { readonly buildingType: string; readonly cargoScaling: DeepReadonly<LevelScaling> },
): number {
  const built = findBuiltStationBuilding(station, docks.buildingType)
  return built ? miningRigCargoForLevel(built.level, docks.cargoScaling) : 0
}

/** The rate multiplier of the station's built rig dock at its level, 1 without one. */
function docksRateMultiplier(
  station: StationState,
  docks: { readonly buildingType: string; readonly rateScaling: DeepReadonly<LevelScaling> },
): number {
  const built = findBuiltStationBuilding(station, docks.buildingType)
  return built ? miningRateMultiplierForLevel(built.level, docks.rateScaling) : 1
}

/**
 * Builds a building in the first free slot when the station accepts the order.
 *
 * @returns The new station, or `null` when the build is refused (unaffordable or queue full).
 */
function tryBuild(
  config: DeepReadonly<GameConfig>,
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
  const result = buildStationBuilding(station, at, {
    id: `scenario-${buildingType}`,
    buildingType,
    slotIndex,
    definition,
  })
  return result.ok ? result.state : null
}
