import type { GameConfig } from '@beltwork/game-config'
import { loadGameCatalog } from '@beltwork/game-config/loader'
import { describe, expect, it } from 'vitest'
import { stationEfficiency, stationSlowdownReason, type StationState } from '../../src/index.js'
import {
  blueprintsAtLevel,
  burnPerHour,
  firstSessionStation,
  HOUR_MS,
  playRigTrip,
  sensibleRigLoad,
  storageRigLoads,
  withBuildingLevels,
  withRigAway,
  withRunningJobs,
} from './constraints.js'
import { scenarioRules } from './first-hour.js'

/**
 * The constraint scenarios of roadmap item `P4-08` on the repository's config (`gameconfig/`):
 * storage, power, heat and water hold the pacing targets that `gameconfig/README.md` records
 * ("Pacing targets of the station constraints"). Each target is a constant of this file, not a
 * config value, since nothing in the game reads it. Like the first-hour budgets, the targets and
 * the values that meet them are working values that the balancing pass (`P7-12`) owns and may
 * change together; a config change that breaks a target is fixed in the same pull request (roadmap
 * section 3.2). Each target also has a test that a config which misses it fails, so that the check
 * is known to bite. The balancing pass kept the storage, power and heat targets and moved the two
 * water targets: the station burns at most a twentieth of what a rig brings home, and one rig load
 * lasts a night of eight hours instead of three hours.
 */

/** Storage at level 1 holds between 8 and 15 full rig loads of the sensible asteroid. */
const STORAGE_RIG_LOADS = { min: 8, max: 15 }
/**
 * The water that the reactor and life support burn in an hour is at most this share of the water
 * that one rig brings home in an hour of continuous mining.
 */
const MAX_BURN_SHARE_OF_RIG_WATER = 0.05
/**
 * One full rig load keeps the reactor and life support supplied for at least this many hours: a
 * night, so that a player who sends a rig before leaving finds the station supplied the next
 * morning.
 */
const MIN_HOURS_PER_RIG_LOAD = 8
/** The level of the radiators at which the station of two factories runs at full speed again. */
const TWO_FACTORY_RADIATOR_LEVEL = 3

const catalog = await loadGameCatalog()
const config = catalog.config as GameConfig

/** A deep, mutable copy of the repository's config (plain JSON), for runs that change a value. */
function configCopy(): GameConfig {
  return JSON.parse(JSON.stringify(catalog.config)) as GameConfig
}

/** The building of a config, which a test changes. */
function buildingOf(changed: GameConfig, buildingId: string) {
  const building = changed.buildings.buildings.find((candidate) => candidate.id === buildingId)
  if (!building) {
    throw new Error(`the config has no ${buildingId}`)
  }
  return building
}

/** The water that a load of the sensible asteroid brings home. */
function waterPerLoad(changed: GameConfig = config): number {
  return sensibleRigLoad(changed, scenarioRules(changed)).get('water') ?? 0
}

/** The water that one rig brings home per hour of continuous mining at the sensible asteroid. */
function rigWaterPerHour(changed: GameConfig = config): number {
  const rules = scenarioRules(changed)
  const trip = playRigTrip(changed, rules, firstSessionStation(changed, rules))
  if (!trip.ok) {
    throw new Error(`the first-session station refuses a launch: ${trip.refusal}`)
  }
  return (waterPerLoad(changed) * HOUR_MS) / trip.durationMs
}

/** The water that the first-session station burns in an hour. */
function stationWaterBurnPerHour(changed: GameConfig = config): number {
  const rules = scenarioRules(changed)
  return burnPerHour(firstSessionStation(changed, rules), rules.station, 'water')
}

/**
 * The station of the first session with one rig away and the given factories running: the rig is
 * away most of the time during play, so the rig dock is active (ADR-0007, section 2).
 */
function runningStation(
  changed: GameConfig,
  levels: Readonly<Record<string, number>>,
  jobs: Readonly<Record<string, string>>,
): StationState {
  const rules = scenarioRules(changed)
  const station = withBuildingLevels(firstSessionStation(changed, rules), levels)
  return withRunningJobs(withRigAway(changed, rules, station), jobs, rules.station)
}

/** Every pair of a refinery blueprint at level 2 and an assembler blueprint at level 1. */
function factoryPairs(changed: GameConfig = config): [string, string][] {
  const rules = scenarioRules(changed).station
  return blueprintsAtLevel(rules, 'refinery', 2).flatMap((refinery) =>
    blueprintsAtLevel(rules, 'assembler', 1).map((assembler): [string, string] => [
      refinery,
      assembler,
    ]),
  )
}

/** The levels of the station of two factories: the assembler's prerequisites at level 2. */
const TWO_FACTORY_LEVELS = { refinery: 2, life_support: 2, assembler: 1 }

/** A copy of the repository's config whose radiators dissipate `base` heat units per second at level 1. */
function withRadiatorBase(base: number): GameConfig {
  const changed = configCopy()
  const scaling = buildingOf(changed, 'radiators').level_scaling[0]
  if (scaling?.stat !== 'heat_dissipation_hps') {
    throw new Error('the radiators have no dissipation stat')
  }
  scaling.base = base
  return changed
}

describe('constraint scenarios: storage', () => {
  it('holds about ten full rig loads at level 1', () => {
    const loads = storageRigLoads(config, scenarioRules(config), 1)

    // 60 m3 against 600 units of common chondrite of 9 250 cm3 on average.
    expect(loads).toBeCloseTo(10.81, 2)
    expect(loads).toBeGreaterThanOrEqual(STORAGE_RIG_LOADS.min)
    expect(loads).toBeLessThanOrEqual(STORAGE_RIG_LOADS.max)
  })

  it('misses the target with the unit volumes of before the constraint pass', () => {
    // A tenth of each volume: storage at level 1 would hold more than a hundred loads.
    const changed = configCopy()
    for (const resource of changed.resources.resources) {
      resource.base_volume_m3 = Math.round(resource.base_volume_m3 * 100_000) / 1_000_000
    }

    expect(storageRigLoads(changed, scenarioRules(changed), 1)).toBeGreaterThan(
      STORAGE_RIG_LOADS.max,
    )
  })
})

describe('constraint scenarios: power and heat', () => {
  it.each(
    [1, 2].flatMap((level) =>
      blueprintsAtLevel(scenarioRules(config).station, 'refinery', level).map(
        (blueprintId): [number, string] => [level, blueprintId],
      ),
    ),
  )(
    'runs one factory at full speed with a rig away: the refinery at level %i running %s',
    (level, blueprintId) => {
      // Life support at the refinery's level, as the gate of P4-05 requires.
      const station = runningStation(
        config,
        { refinery: level, life_support: level },
        { refinery: blueprintId },
      )

      expect(stationEfficiency(station, scenarioRules(config).station)).toMatchObject({
        powerPermille: 1000,
        heatPermille: 1000,
        stationPermille: 1000,
      })
    },
  )

  it.each(factoryPairs())(
    'slows a second factory by heat until the radiators are upgraded: %s with %s',
    (refinery, assembler) => {
      const rules = scenarioRules(config).station
      const jobs = { refinery, assembler }
      const slowed = stationEfficiency(runningStation(config, TWO_FACTORY_LEVELS, jobs), rules)
      const upgraded = stationEfficiency(
        runningStation(
          config,
          { ...TWO_FACTORY_LEVELS, radiators: TWO_FACTORY_RADIATOR_LEVEL },
          jobs,
        ),
        rules,
      )

      // The reactor carries both factories: the investment the second one needs is cooling.
      expect(slowed.powerPermille).toBe(1000)
      expect(slowed.stationPermille).toBeLessThan(1000)
      expect(slowed.stationPermille).toBeGreaterThan(rules.efficiencyFloorPermille)
      expect(stationSlowdownReason(slowed)).toBe('too_hot')
      expect(upgraded.stationPermille).toBe(1000)
    },
  )

  it('slows one factory with the radiators of before the constraint pass', () => {
    // 3.6 heat units per second at level 1, the value at the date of ADR-0007.
    const changed = withRadiatorBase(3.6)

    const station = runningStation(changed, {}, { refinery: 'refine_metal_plates' })

    expect(stationEfficiency(station, scenarioRules(changed).station).stationPermille).toBeLessThan(
      1000,
    )
  })

  it.each(factoryPairs())(
    'leaves two factories slowed at the target level with the radiators of before the constraint pass: %s with %s',
    (refinery, assembler) => {
      const changed = withRadiatorBase(3.6)

      const upgraded = runningStation(
        changed,
        { ...TWO_FACTORY_LEVELS, radiators: TWO_FACTORY_RADIATOR_LEVEL },
        { refinery, assembler },
      )

      expect(
        stationEfficiency(upgraded, scenarioRules(changed).station).stationPermille,
      ).toBeLessThan(1000)
    },
  )

  it.each(factoryPairs())(
    'asks no investment for a second factory with radiators that dissipate twice as much: %s with %s',
    (refinery, assembler) => {
      // 15 heat units per second at level 1: the second factory would run at full speed at once.
      const changed = withRadiatorBase(15)

      const station = runningStation(changed, TWO_FACTORY_LEVELS, { refinery, assembler })

      expect(stationEfficiency(station, scenarioRules(changed).station).stationPermille).toBe(1000)
    },
  )
})

describe('constraint scenarios: water', () => {
  it('burns at most a twentieth of the water that one rig brings home while it mines', () => {
    // 10.8 water an hour against about 393: one 90-water load every 13.7 minutes.
    expect(stationWaterBurnPerHour()).toBeCloseTo(10.8, 6)
    expect(stationWaterBurnPerHour()).toBeLessThanOrEqual(
      MAX_BURN_SHARE_OF_RIG_WATER * rigWaterPerHour(),
    )
  })

  it('keeps the reactor and life support supplied for a night of eight hours with one rig load', () => {
    expect(waterPerLoad()).toBe(90)
    expect(waterPerLoad() / stationWaterBurnPerHour()).toBeGreaterThanOrEqual(
      MIN_HOURS_PER_RIG_LOAD,
    )
  })

  /** A copy of the repository's config with other water burn rates, in units per second. */
  function withBurnRates(rates: Readonly<Record<string, number>>): GameConfig {
    const changed = configCopy()
    for (const [buildingId, rate] of Object.entries(rates)) {
      const rules = buildingOf(changed, buildingId).operational_rules
      if (!rules?.consumes_per_sec) {
        throw new Error(`${buildingId} burns nothing`)
      }
      rules.consumes_per_sec = { water: rate }
    }
    return changed
  }

  it('misses the night with the burn rates of the constraint pass: one load lasted three hours', () => {
    // 0.005 water per second in the reactor and 0.003 in life support, 28.8 water an hour.
    const changed = withBurnRates({ fusion_reactor: 0.005, life_support: 0.003 })

    expect(stationWaterBurnPerHour(changed)).toBeCloseTo(28.8, 6)
    expect(waterPerLoad(changed) / stationWaterBurnPerHour(changed)).toBeLessThan(
      MIN_HOURS_PER_RIG_LOAD,
    )
  })

  it('misses both targets with the burn rates of before the constraint pass', () => {
    // 0.05 water per second in the reactor and 0.03 in life support, 288 water an hour.
    const changed = withBurnRates({ fusion_reactor: 0.05, life_support: 0.03 })

    expect(stationWaterBurnPerHour(changed)).toBeCloseTo(288, 6)
    expect(stationWaterBurnPerHour(changed)).toBeGreaterThan(
      MAX_BURN_SHARE_OF_RIG_WATER * rigWaterPerHour(changed),
    )
    expect(waterPerLoad(changed) / stationWaterBurnPerHour(changed)).toBeLessThan(
      MIN_HOURS_PER_RIG_LOAD,
    )
  })
})
