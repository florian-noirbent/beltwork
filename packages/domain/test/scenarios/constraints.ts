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
 * Pure tools of the constraint scenarios, so that other runs can use them on the values they try.
 */

/**
 * The first level whose rig carries at least the 600 units for which one load of a developed
 * station was tuned.
 */
export const GROWN_DOCKS_LEVEL = 6

export const HOUR_MS = 3_600_000

/** The unit of a burn rate per millisecond (ADR-0007, section 6). */
const MILLIONTHS_PER_UNIT = 1_000_000

/** So that every job a scripted station places can start. */
const AMPLE_INPUT_UNITS = 1_000

/** The cargo at a docks level, split by the template's composition as a return splits a haul. */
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

/** A real number, so a test can bound it on both sides. */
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

/** At the current rates (`burnRates`). */
export function burnPerHour(
  station: StationState,
  rules: StationRules,
  resourceKey: string,
): number {
  const millionthsPerMs = burnRates(station.buildings, rules.consumption).get(resourceKey) ?? 0
  return (millionthsPerMs * HOUR_MS) / MILLIONTHS_PER_UNIT
}

/** From the launch to the return. */
export type RigTrip =
  | {
      readonly ok: true
      /** When the rig came home, its cargo added. */
      readonly station: StationState
      /** From the launch to the return. */
      readonly durationMs: number
    }
  | {
      readonly ok: false
      readonly refusal: MiningLaunchRefusal['code']
    }

/**
 * To a fresh sensible asteroid, at the station's instant. The station runs until the rig is home.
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
 * Played by the scripted player of the first-hour scenario, then left to run until its rig is home.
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
 * Sets the building types it has to the levels, and adds the others in the first free slot, built
 * and idle. The construction rules are not applied: the caller names a station that they allow.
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
 * Gives the station ample inputs and each factory a continuous job, and runs the start pass, whose
 * station factor counts every one of them.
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

/** Sent to a fresh sensible asteroid, so that the rig dock is active. */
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

/** In id order. */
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
