import * as fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { constructionCost, constructionDurationMs } from '../../construction/level-cost.js'
import { expectDomainError } from '../../test-support/expect-domain-error.js'
import { quantityMap } from '../../test-support/quantity-map.js'
import { testStationRules as rules } from '../../test-support/station-rules.js'
import { assertStationState, type StationBuildingState, type StationState } from '../state.js'
import type { BuildingConstruction } from './build.js'
import { upgradeStationBuilding } from './upgrade.js'

// From gameconfig/buildings.json.
const storageDefinition: BuildingConstruction = {
  max_level: 12,
  unlock_prereqs: { buildings_required: [] },
  base_build_cost: { metals: 50, carbon_materials: 25 },
  base_build_time_sec: 120,
  upgrade_curve: { cost_multiplier_per_level: 1.55, time_multiplier_per_level: 1.4 },
}

const lifeSupportDefinition: BuildingConstruction = {
  max_level: 10,
  unlock_prereqs: { buildings_required: [] },
  base_build_cost: { metals: 35, conductors: 20, water: 80 },
  base_build_time_sec: 140,
  upgrade_curve: { cost_multiplier_per_level: 1.5, time_multiplier_per_level: 1.35 },
}

const refineryDefinition: BuildingConstruction = {
  max_level: 10,
  unlock_prereqs: { buildings_required: ['life_support:1'] },
  base_build_cost: { metals: 70, conductors: 25, carbon_materials: 20 },
  base_build_time_sec: 200,
  upgrade_curve: { cost_multiplier_per_level: 1.58, time_multiplier_per_level: 1.42 },
}

const definitions: ReadonlyMap<string, BuildingConstruction> = new Map([
  ['storage', storageDefinition],
  ['life_support', lifeSupportDefinition],
  ['refinery', refineryDefinition],
])

const AT = 60_000

const storage: StationBuildingState = {
  id: 'b-storage',
  buildingType: 'storage',
  slotIndex: 2,
  level: 1,
  upgrade: null,
  job: null,
}

const lifeSupport: StationBuildingState = {
  id: 'b-life',
  buildingType: 'life_support',
  slotIndex: 3,
  level: 1,
  upgrade: null,
  job: null,
}

const station: StationState = {
  id: 'station-1',
  playerId: 'player-1',
  position: { x: 0, y: 0 },
  course: null,
  lastSimulatedAt: AT,
  buildings: [storage, lifeSupport],
  inventory: quantityMap([
    ['metals', 100],
    ['carbon_materials', 50],
    ['water', 7],
  ]),
  consumptionRemainders: new Map(),
  conditions: [],
  miningOperations: [],
  tradeTrips: [],
  walletCredits: 0,
  transitCredits: 0,
  vipUntil: null,
  waitingBuilds: [],
  waitingTrips: [],
  incomingCrates: [],
  asteroids: new Map(),
}

/** `null` when the command succeeded. */
function refusalCode(result: ReturnType<typeof upgradeStationBuilding>): string | null {
  return result.ok ? null : result.refusal.code
}

describe('upgradeStationBuilding', () => {
  it('starts the upgrade to the next level and takes its cost, keeping the level until it ends', () => {
    const result = upgradeStationBuilding(station, AT, 'b-storage', definitions, rules)

    // Storage level 2: 50 * 1.55 = 77.5 metals and 25 * 1.55 = 38.75 carbon materials, rounded
    // up; 120 * 1.4 = 168 seconds.
    const upgraded = { ...storage, upgrade: { startedAt: AT, finishAt: AT + 168_000 } }
    expect(result).toEqual({
      ok: true,
      level: 2,
      cost: { metals: 78, carbon_materials: 39 },
      building: upgraded,
      state: {
        ...station,
        buildings: [upgraded, lifeSupport],
        inventory: quantityMap([
          ['metals', 22],
          ['carbon_materials', 11],
          ['water', 7],
        ]),
      },
    })
    if (result.ok) {
      expect(() => assertStationState(result.state)).not.toThrow()
    }
  })

  it('takes the cost and the time of the level it reaches', () => {
    const level4: StationBuildingState = { ...storage, level: 4 }
    const rich = {
      ...station,
      buildings: [level4, lifeSupport],
      inventory: quantityMap([
        ['metals', 1_000],
        ['carbon_materials', 1_000],
      ]),
    }

    const result = upgradeStationBuilding(rich, AT, 'b-storage', definitions, rules)

    // Level 5: 50 * 1.55^4 = 288.6 metals, 25 * 1.55^4 = 144.3 carbon materials, and
    // 120 * 1.4^4 = 460.99 seconds, each rounded up.
    expect(result).toMatchObject({
      ok: true,
      level: 5,
      cost: { metals: 289, carbon_materials: 145 },
      building: { level: 4, upgrade: { startedAt: AT, finishAt: AT + 461_000 } },
    })
  })

  it('upgrades faster while the station is VIP, in whole seconds', () => {
    const atLevelTwo = { ...station, vipUntil: AT + 1, buildings: [{ ...storage, level: 1 }] }
    const result = upgradeStationBuilding(atLevelTwo, AT, 'b-storage', definitions, rules)

    // Level 2: 120 * 1.4 = 168 seconds.
    expect(result).toMatchObject({
      building: {
        upgrade: { finishAt: AT + Math.ceil(168 / rules.vip.buildSpeedMultiplier) * 1000 },
      },
    })
  })

  it('does not change the state it is given', () => {
    const inventoryBefore = new Map(station.inventory)
    upgradeStationBuilding(station, AT, 'b-storage', definitions, rules)

    expect(station.buildings).toEqual([storage, lifeSupport])
    expect(station.inventory).toEqual(inventoryBefore)
  })

  it('refuses a building the station does not have', () => {
    expect(upgradeStationBuilding(station, AT, 'b-other', definitions, rules)).toEqual({
      ok: false,
      refusal: { code: 'building_not_found' },
    })
  })

  it('refuses a building under construction and one already upgrading', () => {
    const constructing: StationBuildingState = {
      ...storage,
      level: 0,
      upgrade: { startedAt: 0, finishAt: AT + 1 },
    }
    const upgrading: StationBuildingState = {
      ...storage,
      upgrade: { startedAt: 0, finishAt: AT + 1 },
    }

    expect(
      refusalCode(
        upgradeStationBuilding(
          { ...station, buildings: [constructing] },
          AT,
          'b-storage',
          definitions,
          rules,
        ),
      ),
    ).toBe('building_under_construction')
    expect(
      refusalCode(
        upgradeStationBuilding(
          { ...station, buildings: [upgrading] },
          AT,
          'b-storage',
          definitions,
          rules,
        ),
      ),
    ).toBe('building_already_upgrading')
  })

  it('refuses a building at its max_level, before the queue and the cost', () => {
    const atCap: StationBuildingState = { ...storage, level: 12 }
    const upgradingOther: StationBuildingState = {
      ...lifeSupport,
      upgrade: { startedAt: 0, finishAt: AT + 1 },
    }
    const poor = {
      ...station,
      buildings: [atCap, upgradingOther],
      inventory: quantityMap([]),
    }

    expect(upgradeStationBuilding(poor, AT, 'b-storage', definitions, rules)).toEqual({
      ok: false,
      refusal: { code: 'max_level_reached', maxLevel: 12 },
    })
  })

  it('refuses a prerequisite the config raised after the building was built', () => {
    const refinery: StationBuildingState = {
      id: 'b-refinery',
      buildingType: 'refinery',
      slotIndex: 4,
      level: 1,
      upgrade: null,
      job: null,
    }
    const raised = new Map(definitions).set('refinery', {
      ...refineryDefinition,
      unlock_prereqs: { buildings_required: ['life_support:2'] },
    })

    // The prerequisite comes before the life support gate, which refuses level 2 too.
    expect(
      upgradeStationBuilding(
        { ...station, buildings: [storage, lifeSupport, refinery] },
        AT,
        'b-refinery',
        raised,
        rules,
      ),
    ).toEqual({
      ok: false,
      refusal: {
        code: 'prerequisite_not_met',
        requirement: { buildingId: 'life_support', level: 2 },
        currentLevel: 1,
      },
    })
  })

  describe('the life support gate (P4-05)', () => {
    const refineryAt = (level: number): StationBuildingState => ({
      id: 'b-refinery',
      buildingType: 'refinery',
      slotIndex: 4,
      level,
      upgrade: null,
      job: null,
    })
    const rich = (buildings: StationBuildingState[], water = 7): StationState => ({
      ...station,
      buildings,
      inventory: quantityMap([
        ['metals', 10_000],
        ['conductors', 10_000],
        ['carbon_materials', 10_000],
        ['water', water],
      ]),
    })

    it('refuses a factory level above the level of life support, and allows it at that level', () => {
      expect(
        upgradeStationBuilding(
          rich([storage, lifeSupport, refineryAt(1)]),
          AT,
          'b-refinery',
          definitions,
          rules,
        ),
      ).toEqual({ ok: false, refusal: { code: 'life_support_level_too_low', allowedLevel: 1 } })

      const lifeSupport2 = { ...lifeSupport, level: 2 }
      expect(
        upgradeStationBuilding(
          rich([storage, lifeSupport2, refineryAt(1)]),
          AT,
          'b-refinery',
          definitions,
          rules,
        ),
      ).toMatchObject({ ok: true, level: 2 })
    })

    it('reads the level only: dry life support allows its level, and an upgrade counts at the current level', () => {
      const lifeSupport3 = { ...lifeSupport, level: 3 }
      const dry = rich([storage, lifeSupport3, refineryAt(2)], 0)
      expect(upgradeStationBuilding(dry, AT, 'b-refinery', definitions, rules)).toMatchObject({
        ok: true,
        level: 3,
      })

      // Life support upgrading to level 3 still allows level 2, and the queue is full too: the
      // gate comes first.
      const upgrading = { ...lifeSupport, level: 2, upgrade: { startedAt: 0, finishAt: AT + 1 } }
      expect(
        upgradeStationBuilding(
          rich([storage, upgrading, refineryAt(2)]),
          AT,
          'b-refinery',
          definitions,
          rules,
        ),
      ).toEqual({ ok: false, refusal: { code: 'life_support_level_too_low', allowedLevel: 2 } })
    })

    it('allows no factory level above 1 without built life support, and caps no other building', () => {
      // A refinery without prerequisites, so that the gate is the only blocker.
      const unrequired = new Map(definitions).set('refinery', {
        ...refineryDefinition,
        unlock_prereqs: { buildings_required: [] },
      })
      expect(
        upgradeStationBuilding(rich([storage, refineryAt(1)]), AT, 'b-refinery', unrequired, rules),
      ).toEqual({ ok: false, refusal: { code: 'life_support_level_too_low', allowedLevel: 0 } })
      const storage5 = { ...storage, level: 5 }
      expect(
        upgradeStationBuilding(rich([storage5, lifeSupport]), AT, 'b-storage', definitions, rules),
      ).toMatchObject({ ok: true, level: 6 })
    })

    it('comes after max_level_reached', () => {
      const lifeSupport3 = { ...lifeSupport, level: 3 }
      expect(
        upgradeStationBuilding(
          rich([storage, lifeSupport3, refineryAt(10)]),
          AT,
          'b-refinery',
          definitions,
          rules,
        ),
      ).toEqual({ ok: false, refusal: { code: 'max_level_reached', maxLevel: 10 } })
    })
  })

  it('refuses an upgrade while another building is under construction or upgrading (D4)', () => {
    const running: StationBuildingState[] = [
      { ...lifeSupport, level: 0, upgrade: { startedAt: 0, finishAt: AT + 1 } },
      { ...lifeSupport, upgrade: { startedAt: 0, finishAt: AT + 1 } },
    ]

    for (const other of running) {
      expect(
        upgradeStationBuilding(
          { ...station, buildings: [storage, other] },
          AT,
          'b-storage',
          definitions,
          rules,
        ),
      ).toEqual({ ok: false, refusal: { code: 'construction_queue_full', slots: 1 } })
    }
  })

  it('refuses a station that cannot pay, with the units missing of each resource', () => {
    const poor = {
      ...station,
      inventory: quantityMap([
        ['metals', 77],
        ['carbon_materials', 39],
      ]),
    }

    expect(upgradeStationBuilding(poor, AT, 'b-storage', definitions, rules)).toEqual({
      ok: false,
      refusal: { code: 'insufficient_resources', missing: { metals: 1 } },
    })
  })

  it('throws invalid_station_state for a building whose type has no definition', () => {
    expectDomainError(
      () => upgradeStationBuilding(station, AT, 'b-storage', new Map(), rules),
      'invalid_station_state',
    )
  })

  it('never takes more than the station holds, and takes exactly the cost when it upgrades', async () => {
    const amount = fc.integer({ min: 0, max: 400 })
    const level = fc.integer({ min: 1, max: 12 })
    await fc.assert(
      fc.property(amount, amount, level, (metals, carbon, currentLevel) => {
        const inventory = quantityMap([
          ['metals', metals],
          ['carbon_materials', carbon],
        ])
        const building = { ...storage, level: currentLevel }
        const result = upgradeStationBuilding(
          { ...station, buildings: [building], inventory },
          AT,
          'b-storage',
          definitions,
          rules,
        )

        if (currentLevel === storageDefinition.max_level) {
          expect(refusalCode(result)).toBe('max_level_reached')
          return
        }
        const cost = constructionCost(storageDefinition, currentLevel + 1)
        const affordable = metals >= (cost.metals ?? 0) && carbon >= (cost.carbon_materials ?? 0)
        expect(result.ok).toBe(affordable)
        if (result.ok) {
          expect(result.state.inventory.get('metals')).toBe(metals - (cost.metals ?? 0))
          expect(result.state.inventory.get('carbon_materials')).toBe(
            carbon - (cost.carbon_materials ?? 0),
          )
          expect(result.building.level).toBe(currentLevel)
          expect(result.building.upgrade?.finishAt).toBe(
            AT + constructionDurationMs(storageDefinition, currentLevel + 1),
          )
        }
      }),
    )
  })
})
