import {
  allowedFactoryLevel,
  constructionBlockers,
  constructionCost,
  constructionDurationMs,
  evaluateStat,
  findLevelScaling,
  parsePrerequisite,
  type StationRules,
} from '@beltwork/domain'
import {
  parseBuildingRequirement,
  type BuildingDefinition,
  type DeepReadonly,
  type GameCatalog,
} from '@beltwork/game-config'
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

  /** The resources that the extra level costs a level has reached add, in config order. */
  function extraResourcesAt(building: DeepReadonly<BuildingDefinition>, level: number): string[] {
    const base = new Set(Object.keys(building.base_build_cost))
    const added = (building.level_extra_costs ?? [])
      .filter((extraCost) => extraCost.from_level <= level)
      .flatMap((extraCost) => Object.keys(extraCost.cost))
      .filter((resourceId) => !base.has(resourceId))
    return [...new Set(added)]
  }

  /**
   * Whether a level of a building raises a stat, and so pays the stat's `stat_increase_costs`
   * (roadmap item `P5-07`).
   */
  function raisesStat(
    building: DeepReadonly<BuildingDefinition>,
    stat: string,
    level: number,
  ): boolean {
    const scaling = findLevelScaling(building.level_scaling, stat)
    return (
      level > 1 &&
      scaling !== undefined &&
      evaluateStat(scaling, level) > evaluateStat(scaling, level - 1)
    )
  }

  /** The resources that only the stat increase costs of a level add, in config order. */
  function statIncreaseResourcesAt(
    building: DeepReadonly<BuildingDefinition>,
    level: number,
  ): string[] {
    const named = new Set([
      ...Object.keys(building.base_build_cost),
      ...extraResourcesAt(building, level),
    ])
    const added = (building.stat_increase_costs ?? [])
      .filter((increaseCost) => raisesStat(building, increaseCost.stat, level))
      .flatMap((increaseCost) => Object.keys(increaseCost.cost))
      .filter((resourceId) => !named.has(resourceId))
    return [...new Set(added)]
  }

  /**
   * The highest level of each building that a station builds on its way to a level of one
   * building: every level of it up to that one, the levels its prerequisites ask for and, for a
   * factory, the level of life support that the gate needs, each with what it needs in turn.
   */
  function levelsToReach(
    buildingId: string,
    level: number,
    reached = new Map<string, number>(),
  ): Map<string, number> {
    if ((reached.get(buildingId) ?? 0) >= level) {
      return reached
    }
    reached.set(buildingId, level)
    const building = catalog.buildingsById.get(buildingId)
    for (const prerequisite of building?.unlock_prereqs.buildings_required ?? []) {
      const requirement = parseBuildingRequirement(prerequisite)
      levelsToReach(requirement.buildingId, requirement.level, reached)
    }
    if (rules.factoryBuildings.has(buildingId)) {
      for (const [gateBuildingId] of rules.lifeSupport.gateScaling) {
        // The reference rules keep every factory level within the gate at life support's top level.
        const gateMaxLevel = catalog.buildingsById.get(gateBuildingId)?.max_level ?? 1
        let gateLevel = 1
        while (
          gateLevel < gateMaxLevel &&
          allowedFactoryLevel(
            new Map([[gateBuildingId, gateLevel]]),
            rules.lifeSupport.gateScaling,
          ) < level
        ) {
          gateLevel += 1
        }
        levelsToReach(gateBuildingId, gateLevel, reached)
      }
    }
    return reached
  }

  /**
   * Whether a station can make a resource without paying any of another one, `unpaid`, for a
   * building level: a raw resource comes from mining, and any other needs one blueprint whose
   * building reaches the blueprint's level through levels that cost no `unpaid`, and whose inputs
   * can each be made the same way.
   */
  function canMakeWithout(
    resourceId: string,
    unpaid: string,
    making: ReadonlySet<string> = new Set(),
  ): boolean {
    if (making.has(resourceId)) {
      return false
    }
    const makers = catalog.config.blueprints.blueprints.filter((blueprint) =>
      blueprint.outputs.some((output) => output.resource_id === resourceId),
    )
    if (makers.length === 0) {
      // No blueprint makes it: a station has it only if it is raw, mined from asteroids.
      return catalog.resourcesById.get(resourceId)?.tags.includes('raw') ?? false
    }
    const inner = new Set([...making, resourceId])
    return makers.some(
      (blueprint) =>
        [
          ...levelsToReach(blueprint.building_id, blueprint.unlock_prereqs.building_level_min),
        ].every(([buildingId, topLevel]) => {
          const building = catalog.buildingsById.get(buildingId)
          return Array.from({ length: topLevel }, (_, index) => index + 1).every(
            (level) => building && !Object.hasOwn(constructionCost(building, level), unpaid),
          )
        }) && blueprint.inputs.every((input) => canMakeWithout(input.resource_id, unpaid, inner)),
    )
  }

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

  it('gives every level up to max_level a whole cost and duration that never decrease, except the stat increase costs', () => {
    for (const building of catalog.config.buildings.buildings) {
      for (let level = 1; level <= building.max_level; level += 1) {
        const cost = constructionCost(building, level)
        const durationMs = constructionDurationMs(building, level)
        const label = `${building.id} level ${String(level)}`

        expect(Object.keys(cost), label).toEqual([
          ...Object.keys(building.base_build_cost),
          ...extraResourcesAt(building, level),
          ...statIncreaseResourcesAt(building, level),
        ])
        for (const [resourceId, amount] of Object.entries(cost)) {
          expect(Number.isSafeInteger(amount), `${label} ${resourceId}`).toBe(true)
          expect(amount, `${label} ${resourceId}`).toBeGreaterThan(0)
        }
        expect(Number.isSafeInteger(durationMs), label).toBe(true)
        expect(durationMs, label).toBeGreaterThan(0)
        expect(durationMs % 1000, label).toBe(0)

        if (level > 1) {
          const lowerCost = constructionCost(building, level - 1)
          // Only the levels that raise a stat pay its increase cost (P5-07), so a resource that an
          // increase cost names may cost less than at the level below.
          const increaseResources = new Set(
            (building.stat_increase_costs ?? []).flatMap((increaseCost) =>
              Object.keys(increaseCost.cost),
            ),
          )
          for (const [resourceId, amount] of Object.entries(cost)) {
            if (increaseResources.has(resourceId)) {
              continue
            }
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

  it('needs station parts from a middle level of every building, and never at level 1 (P3-09)', () => {
    for (const building of catalog.config.buildings.buildings) {
      expect(constructionCost(building, 1), building.id).not.toHaveProperty('station_parts')
      expect(constructionCost(building, building.max_level), building.id).toHaveProperty(
        'station_parts',
      )
    }
  })

  it('costs rig kits at the levels of the mining docks that add a rig slot, and only there (P5-07)', () => {
    const docks = catalog.buildingsById.get('mining_docks')
    expect(docks).toBeDefined()
    if (docks === undefined) {
      return
    }
    const rigSlotStat = catalog.config.asteroids.mining_rules.rig_slot_stat
    const rigKitLevels = Array.from({ length: docks.max_level }, (_, index) => index + 1).filter(
      (level) => Object.hasOwn(constructionCost(docks, level), 'rig_kits'),
    )
    expect(rigKitLevels).toEqual([3, 5, 7, 9])
    for (const level of rigKitLevels) {
      expect(raisesStat(docks, rigSlotStat, level), `level ${String(level)}`).toBe(true)
    }
    for (const building of catalog.config.buildings.buildings) {
      if (building.id !== 'mining_docks') {
        for (let level = 1; level <= building.max_level; level += 1) {
          expect(constructionCost(building, level), building.id).not.toHaveProperty('rig_kits')
        }
      }
    }
  })

  it('lets a station make each resource of an extra or stat increase cost before it must pay one (P3-09, P5-07)', () => {
    const extraResources = new Set(
      catalog.config.buildings.buildings.flatMap((building) => [
        ...(building.level_extra_costs ?? []).flatMap((extraCost) => Object.keys(extraCost.cost)),
        ...(building.stat_increase_costs ?? []).flatMap((increaseCost) =>
          Object.keys(increaseCost.cost),
        ),
      ]),
    )
    expect([...extraResources].sort()).toEqual(['rig_kits', 'station_parts'])
    for (const resourceId of extraResources) {
      expect(canMakeWithout(resourceId, resourceId), resourceId).toBe(true)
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
