import type { DeepReadonly, GameConfig } from '@beltwork/game-config'
import {
  allocateResourceBreakdown,
  assertStationState,
  burnRates,
  miningRigCargoForLevel,
  nextChangeAt,
  runStartPass,
  simulateStation,
  startFactoryJob,
  stationRigsAway,
  storageCapacityCm3,
  storageUseCm3,
  toQuantity,
  type MiningLaunchRefusal,
  type Quantity,
  type StationBuildingState,
  type StationRules,
  type StationState,
} from '../../src/index.js'
import {
  FIRST_SESSION_TARGETS,
  freshAsteroid,
  launchRig,
  playFirstHour,
  sensibleAsteroid,
  type ScenarioRules,
} from './first-hour.js'

/**
 * Tools of the constraint scenarios of roadmap item `P4-08`: the figures that the pacing targets
 * of `gameconfig/README.md` ("Pacing targets of the station constraints") speak of, each computed
 * by the rules of the domain on a config, so that a test can hold the repository's config to the
 * targets and show that a config that breaks a target fails it. Every function is pure and takes
 * the config or the rules it reads, so the balancing pass (`P7-12`) can run them on the values it
 * tries.
 */

/**
 * The level of grown mining docks: the first level whose rig carries at least the 600 units for
 * which the balancing pass (`P7-12`) tuned what one load does for a developed station. Rigs carried
 * them at every level before their cargo grew with the docks (owner decision of 2026-12-22).
 */
export const GROWN_DOCKS_LEVEL = 6

/** Milliseconds in one hour. */
export const HOUR_MS = 3_600_000

/** Millionths of a unit in one unit, the unit of a burn rate per millisecond (ADR-0007, section 6). */
const MILLIONTHS_PER_UNIT = 1_000_000

/** Units of each input that a scripted station holds so that every job it places can start. */
const AMPLE_INPUT_UNITS = 1_000

/**
 * A full load of a rig at the sensible asteroid (`sensibleAsteroid`): the cargo of the rig at a
 * docks level (`miningRigCargoForLevel`), split by the template's composition as a return splits a haul
 * (`allocateResourceBreakdown`).
 *
 * @param config The game config.
 * @param rules The scenario's rules.
 * @param docksLevel The level of the mining docks.
 * @returns Whole units by resource key.
 * @throws Error when the config has no template of that id, which `sensibleAsteroid` rules out.
 */
export function sensibleRigLoad(
  config: DeepReadonly<GameConfig>,
  rules: ScenarioRules,
  docksLevel: number,
): Map<string, Quantity> {
  const { templateId } = sensibleAsteroid(config)
  const template = config.asteroids.asteroid_templates.find(
    (candidate) => candidate.id === templateId,
  )
  if (!template) {
    throw new Error(`the config has no asteroid template ${templateId}`)
  }
  return allocateResourceBreakdown(
    miningRigCargoForLevel(docksLevel, rules.docks.cargoScaling),
    template.composition,
  )
}

/**
 * How many full rig loads of the sensible asteroid (`sensibleRigLoad`) fit in the storage of a
 * station whose storage buildings are at a level: the capacity of every building type that scales
 * the storage stat, at that level, divided by the room one load takes. The answer is a real
 * number, so a test can bound it on both sides.
 *
 * @example
 * // Storage at level 1 holds 60 m3, and a load of 150 units of common chondrite takes 1.39 m3.
 * storageRigLoads(config, rules, 1, 1) // 43.2...
 *
 * @param config The game config.
 * @param rules The scenario's rules.
 * @param level The level of the storage buildings.
 * @param docksLevel The level of the mining docks, which sets the load.
 * @returns Loads that fit, 0 when nothing scales the capacity.
 */
export function storageRigLoads(
  config: DeepReadonly<GameConfig>,
  rules: ScenarioRules,
  level: number,
  docksLevel: number,
): number {
  const storage = rules.station.storage
  const buildings = [...storage.capacityScaling.keys()].map(
    (buildingType, index): StationBuildingState => ({
      id: `storage-${index}`,
      buildingType,
      slotIndex: index + 1,
      level,
      upgrade: null,
      job: null,
    }),
  )
  const loadCm3 = storageUseCm3(sensibleRigLoad(config, rules, docksLevel), storage)
  return storageCapacityCm3(buildings, storage) / loadCm3
}

/**
 * The units of a resource that a station's built buildings burn in one hour at their current
 * rates (`burnRates`, ADR-0007, section 6).
 *
 * @param station The station.
 * @param rules The station rules.
 * @param resourceKey The resource, such as `water`.
 * @returns Units per hour, 0 when nothing burns it.
 */
export function burnPerHour(
  station: StationState,
  rules: StationRules,
  resourceKey: string,
): number {
  const millionthsPerMs = burnRates(station.buildings, rules.consumption).get(resourceKey) ?? 0
  return (millionthsPerMs * HOUR_MS) / MILLIONTHS_PER_UNIT
}

/** One rig trip that a scenario played, from the launch to the return. */
export type RigTrip =
  | {
      readonly ok: true
      /** The station at the instant the rig came home, its cargo added. */
      readonly station: StationState
      /** Milliseconds from the launch to the return. */
      readonly durationMs: number
    }
  | {
      readonly ok: false
      /** Why the station refused the launch. */
      readonly refusal: MiningLaunchRefusal['code']
    }

/**
 * Sends one rig of a station with no rig away to a fresh sensible asteroid (`freshAsteroid`) at the
 * station's instant, and runs the station to the instant the rig is home, with every change on the
 * way (cycles, burn, the dry instant) as a settle applies it.
 *
 * @param config The game config.
 * @param rules The scenario's rules.
 * @param station The station, with no rig away.
 * @returns The station at the return and the trip's duration, or the launch refusal.
 * @throws Error when a rig of the station is already away, or when the rig does not come home.
 */
export function playRigTrip(
  config: DeepReadonly<GameConfig>,
  rules: ScenarioRules,
  station: StationState,
): RigTrip {
  if (stationRigsAway(station) > 0) {
    throw new Error('playRigTrip needs a station with no rig away')
  }
  const launchedAt = station.lastSimulatedAt
  const asteroid = freshAsteroid(sensibleAsteroid(config), 1)
  const launch = launchRig(rules, station, asteroid, launchedAt, 'constraint-trip')
  if (!launch.ok) {
    return { ok: false, refusal: launch.refusal.code }
  }
  let state: StationState = {
    ...station,
    miningOperations: [...station.miningOperations, launch.transition.operation],
  }
  while (stationRigsAway(state) > 0) {
    const next = nextChangeAt(state, rules.station)
    if (next === null) {
      throw new Error('the rig is away but the station reports no next change')
    }
    state = simulateStation(state, state.lastSimulatedAt, next, rules.station).state
  }
  return { ok: true, station: state, durationMs: state.lastSimulatedAt - launchedAt }
}

/**
 * The station at the end of the first session (`FIRST_SESSION_TARGETS`), played by the scripted
 * player of the first-hour scenario on the config, and then left to run until its rig is home, so
 * that no rig is away.
 *
 * @param config The game config.
 * @param rules The scenario's rules.
 * @returns The station, simulated to the return of its last rig.
 * @throws Error when the first session does not end within two hours.
 */
export function firstSessionStation(
  config: DeepReadonly<GameConfig>,
  rules: ScenarioRules,
): StationState {
  const session = playFirstHour(config, {
    targets: FIRST_SESSION_TARGETS,
    horizonMs: 2 * HOUR_MS,
  })
  if (session.targetBuiltAfterMs === null) {
    throw new Error('the first session does not end within two hours')
  }
  let state = session.station
  while (stationRigsAway(state) > 0) {
    const next = nextChangeAt(state, rules.station)
    if (next === null) {
      throw new Error('a rig is away but the station reports no next change')
    }
    state = simulateStation(state, state.lastSimulatedAt, next, rules.station).state
  }
  return state
}

/**
 * A station with buildings at the given levels, for a question about what such a station can run:
 * each building type that the station has is set to its level, built and with no upgrade, and
 * each one that it lacks is added in the first free slot, built and idle. The construction rules
 * (costs, prerequisites, the life support gate) are not applied: the caller names a station that
 * they allow.
 *
 * @param station The station.
 * @param levels The level of each building type to set or add.
 * @returns The station with those buildings.
 */
export function withBuildingLevels(
  station: StationState,
  levels: Readonly<Record<string, number>>,
): StationState {
  const buildings = station.buildings.map((building) =>
    building.buildingType in levels
      ? { ...building, level: levels[building.buildingType] ?? building.level, upgrade: null }
      : building,
  )
  const usedSlots = new Set(buildings.map((building) => building.slotIndex))
  for (const [buildingType, level] of Object.entries(levels)) {
    if (buildings.some((building) => building.buildingType === buildingType)) {
      continue
    }
    let slotIndex = 1
    while (usedSlots.has(slotIndex)) {
      slotIndex += 1
    }
    usedSlots.add(slotIndex)
    buildings.push({
      id: `scenario-${buildingType}`,
      buildingType,
      slotIndex,
      level,
      upgrade: null,
      job: null,
    })
  }
  const state: StationState = {
    ...station,
    buildings: buildings.sort((left, right) => left.slotIndex - right.slotIndex),
  }
  assertStationState(state)
  return state
}

/**
 * A station whose factories run the given blueprints: the station holds 1 000 units of every input
 * of each blueprint (so that every cycle starts and the station stays within its storage at the
 * levels the scenarios use), each factory gets a continuous job, and the start pass starts them,
 * with the station factor that counts every one of them (ADR-0007, section 7).
 *
 * @param station The station, with no job on these factories.
 * @param jobs The blueprint that each factory building type runs.
 * @param rules The station rules.
 * @returns The station after the start pass, every one of these jobs running.
 * @throws Error when the station lacks a factory or refuses a job, or when a job does not run after
 *   the start pass (the station is over capacity, for one), so that a factor is never read from a
 *   station whose factories stand still.
 */
export function withRunningJobs(
  station: StationState,
  jobs: Readonly<Record<string, string>>,
  rules: StationRules,
): StationState {
  const inventory = new Map(station.inventory)
  for (const blueprintId of Object.values(jobs)) {
    for (const input of rules.blueprints.get(blueprintId)?.inputs ?? []) {
      inventory.set(input.resourceKey, toQuantity(AMPLE_INPUT_UNITS))
    }
  }
  let state: StationState = { ...station, inventory }
  for (const [buildingType, blueprintId] of Object.entries(jobs)) {
    const building = state.buildings.find((candidate) => candidate.buildingType === buildingType)
    if (!building) {
      throw new Error(`the station has no ${buildingType}`)
    }
    const started = startFactoryJob(state, building.id, { blueprintId, targetCycles: null }, rules)
    if (!started.ok) {
      throw new Error(`${buildingType} refuses ${blueprintId}: ${started.refusal.code}`)
    }
    state = started.state
  }
  const running = runStartPass(state, rules).state
  for (const buildingType of Object.keys(jobs)) {
    const job = running.buildings.find((candidate) => candidate.buildingType === buildingType)?.job
    if (job?.status !== 'running') {
      throw new Error(`the job of ${buildingType} does not run: ${job?.status ?? 'no job'}`)
    }
  }
  return running
}

/**
 * The same station with one rig away, sent to a fresh sensible asteroid at the station's instant,
 * so that the rig dock is active (ADR-0007, section 2).
 *
 * @param config The game config.
 * @param rules The scenario's rules.
 * @param station The station, with a free rig.
 * @returns The station with the rig away.
 * @throws Error when the station refuses the launch.
 */
export function withRigAway(
  config: DeepReadonly<GameConfig>,
  rules: ScenarioRules,
  station: StationState,
): StationState {
  const asteroid = freshAsteroid(sensibleAsteroid(config), 1)
  const launch = launchRig(rules, station, asteroid, station.lastSimulatedAt, 'constraint-rig')
  if (!launch.ok) {
    throw new Error(`the station refuses the launch: ${launch.refusal.code}`)
  }
  return {
    ...station,
    miningOperations: [...station.miningOperations, launch.transition.operation],
  }
}

/**
 * The blueprints that a factory building type can run at a level (`unlock_prereqs` of
 * `blueprints.json`), in id order.
 *
 * @param rules The station rules.
 * @param buildingType The factory building type.
 * @param level Its level.
 * @returns Blueprint ids.
 */
export function blueprintsAtLevel(
  rules: StationRules,
  buildingType: string,
  level: number,
): string[] {
  return [...rules.blueprints.values()]
    .filter(
      (blueprint) => blueprint.buildingType === buildingType && blueprint.minBuildingLevel <= level,
    )
    .map((blueprint) => blueprint.id)
    .sort()
}
