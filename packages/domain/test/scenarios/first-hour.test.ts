import type { GameConfig } from '@beltwork/game-config'
import { loadGameCatalog } from '@beltwork/game-config/loader'
import { describe, expect, it } from 'vitest'
import {
  buildPlan,
  FIRST_SESSION_TARGETS,
  newScenarioStation,
  playFirstHour,
  sensibleAsteroid,
  type ScenarioResult,
} from './first-hour.js'

/**
 * The first-hour scenario of roadmap item `P2-07` on the repository's config (`gameconfig/`): a
 * new player who plays sensibly builds a refinery within {@link REFINERY_BUDGET_MS}. The budget is
 * the pacing target that `gameconfig/README.md` records for the starter station. A config change
 * that breaks the scenario is fixed in the same pull request (roadmap section 3.2), by other
 * values that keep the target. Only the balancing pass (`P7-12`), which owns the targets, moves
 * them: it kept the refinery budget, shortened the Trade Dock budget from 25 to 22 minutes, and
 * added the target that the kit pays for the radiators while the first rig is away.
 */

/** The refinery is built within 20 minutes of the station's creation. */
const REFINERY_BUDGET_MS = 20 * 60_000
/**
 * The Trade Dock is built within 22 minutes of the station's creation, after the refinery: a new
 * player reaches level 1 in the first session (roadmap decision D22, item `P6-07`). The first rig
 * load and the kit pay for the refinery, and the second load for the dock.
 */
const TRADE_DOCK_BUDGET_MS = 22 * 60_000
/**
 * The first round trip takes at most this long, so that a session of 15 minutes holds two trips
 * (owner decision of 2026-12-22: the first trips are small and fast).
 */
const FIRST_TRIP_BUDGET_MS = 7.5 * 60_000
/** The run stops after two hours, far beyond the budgets. */
const HORIZON_MS = 2 * 60 * 60_000

const catalog = await loadGameCatalog()

/** A deep, mutable copy of the repository's config (plain JSON), for runs that change a value. */
function configCopy(): GameConfig {
  return JSON.parse(JSON.stringify(catalog.config)) as GameConfig
}

function playToRefinery(config: GameConfig = catalog.config as GameConfig): ScenarioResult {
  return playFirstHour(config, { targets: ['refinery'], horizonMs: HORIZON_MS })
}

/** The first session (`FIRST_SESSION_TARGETS`): the refinery with what it requires, the Trade Dock. */
function playFirstSession(config: GameConfig = catalog.config as GameConfig): ScenarioResult {
  return playFirstHour(config, { targets: FIRST_SESSION_TARGETS, horizonMs: HORIZON_MS })
}

/** A copy of the config in which one building costs `factor` times as much. */
function withCostTimes(buildingId: string, factor: number): GameConfig {
  const config = configCopy()
  const building = config.buildings.buildings.find((candidate) => candidate.id === buildingId)
  if (!building) {
    throw new Error(`the config has no ${buildingId}`)
  }
  building.base_build_cost = Object.fromEntries(
    Object.entries(building.base_build_cost).map(([resource, amount]) => [
      resource,
      amount * factor,
    ]),
  )
  return config
}

/** The run's actions in minutes, so that a failed budget explains itself. */
function report(result: ScenarioResult): string {
  const lines = result.actions.map((action) =>
    action.kind === 'build'
      ? `${(action.at / 60_000).toFixed(1)} min: build ${action.buildingType}`
      : `${(action.at / 60_000).toFixed(1)} min: launch a rig for ${action.units} units`,
  )
  return [...lines, `refused launches: ${result.refusedLaunches.join(', ') || 'none'}`].join('\n')
}

describe('first-hour scenario', () => {
  it('starts from the station that new-station.json describes', () => {
    const station = newScenarioStation(catalog.config)

    expect(station.buildings.map((building) => [building.buildingType, building.level])).toEqual(
      catalog.config.newStation.startup_buildings.map((startup) => [
        startup.building_id,
        startup.level,
      ]),
    )
    expect(Object.fromEntries(station.inventory)).toEqual(
      Object.fromEntries(
        catalog.config.newStation.startup_resources.map((line) => [line.resource_key, line.amount]),
      ),
    )
  })

  it('plans life support and the radiators, which the refinery requires and a new station lacks, then the refinery', () => {
    expect(buildPlan(catalog.config, newScenarioStation(catalog.config), ['refinery'])).toEqual([
      'life_support',
      'radiators',
      'refinery',
    ])
  })

  it('plans the Trade Dock after the refinery: the core holds what it requires', () => {
    expect(
      buildPlan(catalog.config, newScenarioStation(catalog.config), FIRST_SESSION_TARGETS),
    ).toEqual(['life_support', 'radiators', 'refinery', 'trade_dock'])
  })

  it('mines the most frequent asteroid at its expected nearest distance', () => {
    // 200 asteroids on 10 000 x 10 000, common chondrite at weight 40 of 100: 1 / (2 √8e-7).
    expect(sensibleAsteroid(catalog.config)).toEqual({
      templateId: 'common_chondrite',
      distance: 559,
      units: 9_000,
      yieldMultiplier: 1,
    })
  })

  it('pays for the first building of the plan from the starting kit and launches a rig at once', () => {
    const result = playToRefinery()

    expect(result.actions.slice(0, 2)).toEqual([
      { kind: 'build', at: 0, buildingType: 'life_support' },
      { kind: 'launch', at: 0, units: expect.any(Number) as unknown },
    ])
    expect(result.refusedLaunches).toEqual([])
  })

  it('brings the first small load home within half of a 15 minute session', () => {
    const result = playFirstSession()
    const [first, second] = result.actions.filter((action) => action.kind === 'launch')

    expect(first, report(result)).toMatchObject({ at: 0, units: 150 })
    expect(second?.at ?? Infinity, report(result)).toBeLessThanOrEqual(FIRST_TRIP_BUDGET_MS)
  })

  it('misses that target with the 600 units that a rig carried at every level before', () => {
    const config = configCopy()
    for (const building of config.buildings.buildings) {
      for (const scaling of building.level_scaling) {
        if (scaling.stat === config.asteroids.mining_rules.rig_cargo_stat) {
          scaling.base = 600
        }
      }
    }
    const result = playFirstSession(config)

    const second = result.actions.filter((action) => action.kind === 'launch')[1]
    expect(second?.at ?? Infinity, report(result)).toBeGreaterThan(FIRST_TRIP_BUDGET_MS)
  })

  it('builds a refinery within the budget', () => {
    const result = playToRefinery()

    expect(result.targetBuiltAfterMs, report(result)).not.toBeNull()
    expect(result.targetBuiltAfterMs ?? Infinity, report(result)).toBeLessThanOrEqual(
      REFINERY_BUDGET_MS,
    )
  })

  it('misses the budget when the refinery costs three times as much', () => {
    const result = playToRefinery(withCostTimes('refinery', 3))

    expect(result.targetBuiltAfterMs ?? Infinity, report(result)).toBeGreaterThan(
      REFINERY_BUDGET_MS,
    )
  })

  it('builds life support and the radiators from the kit while the first rig is away', () => {
    const result = playFirstSession()
    const firstRigHome = result.actions.filter((action) => action.kind === 'launch')[1]?.at

    expect(firstRigHome, report(result)).toBeDefined()
    expect(result.builtAfterMs.get('life_support') ?? Infinity, report(result)).toBeLessThan(
      firstRigHome ?? 0,
    )
    expect(result.builtAfterMs.get('radiators') ?? Infinity, report(result)).toBeLessThan(
      firstRigHome ?? 0,
    )
  })

  it('waits for the first rig to build the radiators at their cost of before the balancing pass', () => {
    // 55 metals and 40 water: life support takes 35 of the kit's 50 metals.
    const config = configCopy()
    const radiators = config.buildings.buildings.find((building) => building.id === 'radiators')
    if (!radiators) {
      throw new Error('the config has no radiators')
    }
    radiators.base_build_cost = { metals: 55, water: 40 }

    const result = playFirstSession(config)
    const firstRigHome = result.actions.filter((action) => action.kind === 'launch')[1]?.at

    expect(result.builtAfterMs.get('radiators') ?? 0, report(result)).toBeGreaterThan(
      firstRigHome ?? Infinity,
    )
  })

  it('builds the Trade Dock after the refinery within the first session', () => {
    const result = playFirstSession()

    expect(result.builtAfterMs.get('refinery') ?? Infinity, report(result)).toBeLessThanOrEqual(
      REFINERY_BUDGET_MS,
    )
    expect(result.builtAfterMs.get('refinery') ?? Infinity, report(result)).toBeLessThan(
      result.builtAfterMs.get('trade_dock') ?? 0,
    )
    expect(result.targetBuiltAfterMs, report(result)).not.toBeNull()
    expect(result.targetBuiltAfterMs ?? Infinity, report(result)).toBeLessThanOrEqual(
      TRADE_DOCK_BUDGET_MS,
    )
  })

  it('keeps the reactor and life support fed with water through the first session (P4-08)', () => {
    const result = playFirstSession()

    expect(result.targetBuiltAfterMs, report(result)).not.toBeNull()
    expect(result.firstDryAfterMs, report(result)).toBeNull()
  })

  it('runs dry in the first session when the kit holds only the water that life support costs', () => {
    // The burn rates of before the constraint pass (0.05 and 0.03 water per second) do not miss
    // this target: the first rig came home before the kit's water was burned. A kit of 80 water
    // does: life support takes all of it, the reactor is dry until the first rig is home, and the
    // radiators wait for that rig's water.
    const config = configCopy()
    const water = config.newStation.startup_resources.find(
      (resource) => resource.resource_key === 'water',
    )
    if (!water) {
      throw new Error('the kit has no water')
    }
    water.amount = 80

    const result = playFirstSession(config)

    expect(result.firstDryAfterMs, report(result)).not.toBeNull()
  })

  it('misses the first session when the Trade Dock costs three times as much', () => {
    const result = playFirstSession(withCostTimes('trade_dock', 3))

    expect(result.targetBuiltAfterMs ?? Infinity, report(result)).toBeGreaterThan(
      TRADE_DOCK_BUDGET_MS,
    )
  })

  it('cannot pay for life support at once when it costs more than the starting kit holds', () => {
    const config = configCopy()
    const lifeSupport = config.buildings.buildings.find(
      (building) => building.id === 'life_support',
    )
    if (!lifeSupport) {
      throw new Error('the config has no life support')
    }
    lifeSupport.base_build_cost = { ...lifeSupport.base_build_cost, conductors: 1_000 }

    const result = playToRefinery(config)

    expect(result.actions[0]).toEqual({
      kind: 'launch',
      at: 0,
      units: expect.any(Number) as unknown,
    })
    expect(result.actions.some((action) => action.kind === 'build' && action.at === 0)).toBe(false)
  })
})
