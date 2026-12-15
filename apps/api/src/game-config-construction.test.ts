import {
  allowedFactoryLevel,
  constructionBlockers,
  constructionCost,
  constructionDurationMs,
  parsePrerequisite,
  type StationRules,
} from '@beltwork/domain'
import { parseBuildingRequirement, type GameCatalog } from '@beltwork/game-config'
import { beforeAll, describe, expect, it } from 'vitest'
import { loadApiGameConfig } from './game-config.js'

/**
 * The construction rules of `@beltwork/domain` applied to the repository's `gameconfig/`. The
 * domain tests use fixed curves, because the domain may not load the config, so they keep passing
 * when `buildings.json` changes. These tests read the real file: a config change that the rules
 * cannot work with fails here.
 */
describe('construction rules on the repository config', () => {
  let catalog: GameCatalog
  let rules: StationRules

  beforeAll(async () => {
    const config = await loadApiGameConfig()
    catalog = config.catalog
    rules = config.stationRules
  })

  it('parses every prerequisite like the config package does', () => {
    const prerequisites = catalog.config.buildings.buildings.flatMap(
      (building) => building.unlock_prereqs.buildings_required,
    )
    expect(prerequisites.length).toBeGreaterThan(0)
    for (const prerequisite of prerequisites) {
      expect(parsePrerequisite(prerequisite)).toEqual(parseBuildingRequirement(prerequisite))
    }
  })

  it('gives level 1 the base cost and the base time of every building', () => {
    for (const building of catalog.config.buildings.buildings) {
      expect(constructionCost(building, 1), building.id).toEqual(building.base_build_cost)
      expect(constructionDurationMs(building, 1), building.id).toBe(
        Math.ceil(building.base_build_time_sec) * 1000,
      )
    }
  })

  it('gives every level up to max_level a whole cost and duration that never decrease', () => {
    for (const building of catalog.config.buildings.buildings) {
      for (let level = 1; level <= building.max_level; level += 1) {
        const cost = constructionCost(building, level)
        const durationMs = constructionDurationMs(building, level)
        const label = `${building.id} level ${String(level)}`

        expect(Object.keys(cost), label).toEqual(Object.keys(building.base_build_cost))
        for (const [resourceId, amount] of Object.entries(cost)) {
          expect(Number.isSafeInteger(amount), `${label} ${resourceId}`).toBe(true)
          expect(amount, `${label} ${resourceId}`).toBeGreaterThan(0)
        }
        expect(Number.isSafeInteger(durationMs), label).toBe(true)
        expect(durationMs, label).toBeGreaterThan(0)
        expect(durationMs % 1000, label).toBe(0)

        if (level > 1) {
          const lowerCost = constructionCost(building, level - 1)
          for (const [resourceId, amount] of Object.entries(cost)) {
            expect(amount, `${label} ${resourceId}`).toBeGreaterThanOrEqual(
              lowerCost[resourceId] ?? 0,
            )
          }
          expect(durationMs, label).toBeGreaterThanOrEqual(
            constructionDurationMs(building, level - 1),
          )
        }
      }
    }
  })

  it('lets a station with every building at max_level start any level of any building', () => {
    const levels = new Map(
      catalog.config.buildings.buildings.map((building) => [building.id, building.max_level]),
    )
    for (const building of catalog.config.buildings.buildings) {
      for (let level = 1; level <= building.max_level; level += 1) {
        expect(
          constructionBlockers(building, level, { levels, statuses: [] }),
          `${building.id} level ${String(level)}`,
        ).toEqual([])
      }
      expect(
        constructionBlockers(building, building.max_level + 1, { levels, statuses: [] }),
        building.id,
      ).toEqual([{ code: 'max_level_reached', maxLevel: building.max_level }])
    }
  })

  it('lets a factory reach the level of life support and no higher (P4-05)', () => {
    expect(catalog.config.buildings.station_constraints.factory_gate_stat).toBe(
      'max_factory_level_gate',
    )
    expect([...rules.lifeSupport.gateScaling.keys()]).toEqual(['life_support'])
    expect(allowedFactoryLevel(new Map(), rules.lifeSupport.gateScaling)).toBe(0)
    const lifeSupport = catalog.buildingsById.get('life_support')
    for (let level = 1; level <= (lifeSupport?.max_level ?? 0); level += 1) {
      expect(
        allowedFactoryLevel(new Map([['life_support', level]]), rules.lifeSupport.gateScaling),
      ).toBe(level)
    }
    expect([...rules.factoryBuildings.keys()].sort()).toEqual(['assembler', 'refinery'])
  })
})
