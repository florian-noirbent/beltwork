import type { GameConfig } from '@beltwork/game-config'
import { loadGameCatalog } from '@beltwork/game-config/loader'
import { describe, expect, it } from 'vitest'
import {
  buildPlan,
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
 * values that keep the target. Only the balancing pass (`P7-12`), which owns the target, moves it.
 */

/** The refinery is built within 20 minutes of the station's creation. */
const REFINERY_BUDGET_MS = 20 * 60_000
/** The run stops after two hours, far beyond the budget. */
const HORIZON_MS = 2 * 60 * 60_000

const catalog = await loadGameCatalog()

/** A deep, mutable copy of the repository's config (plain JSON), for runs that change a value. */
function configCopy(): GameConfig {
  return JSON.parse(JSON.stringify(catalog.config)) as GameConfig
}

function playToRefinery(config: GameConfig = catalog.config as GameConfig): ScenarioResult {
  return playFirstHour(config, { target: 'refinery', horizonMs: HORIZON_MS })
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

  it('plans the prerequisites of the refinery that a new station lacks, then the refinery', () => {
    expect(buildPlan(catalog.config, newScenarioStation(catalog.config), 'refinery')).toEqual([
      'life_support',
      'refinery',
    ])
  })

  it('mines the most frequent asteroid at its expected nearest distance', () => {
    // 200 asteroids on 10 000 x 10 000, common chondrite at weight 40 of 100: 1 / (2 √8e-7).
    expect(sensibleAsteroid(catalog.config)).toEqual({
      templateId: 'common_chondrite',
      distance: 559,
      units: 1_800,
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

  it('builds a refinery within the budget', () => {
    const result = playToRefinery()

    expect(result.targetBuiltAfterMs, report(result)).not.toBeNull()
    expect(result.targetBuiltAfterMs ?? Infinity, report(result)).toBeLessThanOrEqual(
      REFINERY_BUDGET_MS,
    )
  })

  it('misses the budget when the refinery costs three times as much', () => {
    const config = configCopy()
    const refinery = config.buildings.buildings.find((building) => building.id === 'refinery')
    if (!refinery) {
      throw new Error('the config has no refinery')
    }
    refinery.base_build_cost = Object.fromEntries(
      Object.entries(refinery.base_build_cost).map(([resource, amount]) => [resource, amount * 3]),
    )

    const result = playToRefinery(config)

    expect(result.targetBuiltAfterMs ?? Infinity, report(result)).toBeGreaterThan(
      REFINERY_BUDGET_MS,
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
