import * as fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { constructionCost, constructionDurationMs } from '../../construction/level-cost.js'
import { expectDomainError } from '../../test-support/expect-domain-error.js'
import { testStationRules as rules } from '../../test-support/station-rules.js'
import { quantityMap } from '../../test-support/quantity-map.js'
import { assertStationState, type StationBuildingState, type StationState } from '../state.js'
import { buildStationBuilding, type BuildingConstruction } from './build.js'
import { resourceShortfall } from './cost.js'

// From gameconfig/buildings.json.
const fusionReactor: BuildingConstruction = {
  max_level: 10,
  unlock_prereqs: { buildings_required: [] },
  base_build_cost: { metals: 80, conductors: 30, carbon_materials: 20 },
  base_build_time_sec: 180,
  upgrade_curve: { cost_multiplier_per_level: 1.6, time_multiplier_per_level: 1.45 },
}

const refinery: BuildingConstruction = {
  max_level: 10,
  unlock_prereqs: { buildings_required: ['life_support:1'] },
  base_build_cost: { metals: 70, conductors: 25, carbon_materials: 20 },
  base_build_time_sec: 200,
  upgrade_curve: { cost_multiplier_per_level: 1.58, time_multiplier_per_level: 1.42 },
}

const AT = 60_000

const storage: StationBuildingState = {
  id: 'b-storage',
  buildingType: 'storage',
  slotIndex: 2,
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
  buildings: [storage],
  inventory: quantityMap([
    ['metals', 100],
    ['conductors', 30],
    ['carbon_materials', 25],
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

const reactorOrder = {
  id: 'b-reactor',
  buildingType: 'fusion_reactor',
  slotIndex: 1,
  definition: fusionReactor,
}

describe('buildStationBuilding', () => {
  it('adds the building at level 0 with its construction and takes the cost of level 1', () => {
    const result = buildStationBuilding(station, AT, reactorOrder, rules)

    expect(result).toEqual({
      ok: true,
      cost: { metals: 80, conductors: 30, carbon_materials: 20 },
      building: {
        id: 'b-reactor',
        buildingType: 'fusion_reactor',
        slotIndex: 1,
        level: 0,
        upgrade: { startedAt: AT, finishAt: AT + 180_000 },
        job: null,
      },
      state: {
        ...station,
        buildings: [
          {
            id: 'b-reactor',
            buildingType: 'fusion_reactor',
            slotIndex: 1,
            level: 0,
            upgrade: { startedAt: AT, finishAt: AT + 180_000 },
            job: null,
          },
          storage,
        ],
        // A resource the cost takes entirely keeps its row at zero; one outside the cost is kept.
        inventory: quantityMap([
          ['metals', 20],
          ['conductors', 0],
          ['carbon_materials', 5],
          ['water', 7],
        ]),
      },
    })
    if (result.ok) {
      expect(() => assertStationState(result.state)).not.toThrow()
    }
  })

  it('builds faster while the station is VIP at the start, whatever happens later', () => {
    const finishAt = (vipUntil: number | null) => {
      const result = buildStationBuilding({ ...station, vipUntil }, AT, reactorOrder, rules)
      return result.ok ? result.building.upgrade?.finishAt : undefined
    }
    expect(finishAt(AT + 1)).toBe(AT + 180_000 / rules.vip.buildSpeedMultiplier)
    expect(finishAt(AT)).toBe(AT + 180_000)
  })

  it('does not change the state it is given', () => {
    const inventoryBefore = new Map(station.inventory)
    buildStationBuilding(station, AT, reactorOrder, rules)

    expect(station.buildings).toEqual([storage])
    expect(station.inventory).toEqual(inventoryBefore)
  })

  it('refuses a type the station has, built or under construction', () => {
    const constructing: StationBuildingState = {
      ...storage,
      level: 0,
      upgrade: { startedAt: 0, finishAt: AT + 1 },
    }
    for (const existing of [storage, constructing]) {
      expect(
        buildStationBuilding(
          { ...station, buildings: [existing] },
          AT,
          {
            ...reactorOrder,
            buildingType: 'storage',
          },
          rules,
        ),
      ).toEqual({ ok: false, refusal: { code: 'building_type_already_exists' } })
    }
  })

  it('refuses an occupied slot', () => {
    expect(buildStationBuilding(station, AT, { ...reactorOrder, slotIndex: 2 }, rules)).toEqual({
      ok: false,
      refusal: { code: 'slot_occupied' },
    })
  })

  it('refuses an unmet prerequisite, also while the required building is under construction', () => {
    const lifeSupport: StationBuildingState = {
      id: 'b-life',
      buildingType: 'life_support',
      slotIndex: 3,
      level: 0,
      upgrade: { startedAt: 0, finishAt: AT + 1 },
      job: null,
    }
    const order = { ...reactorOrder, buildingType: 'refinery', definition: refinery }

    for (const buildings of [[storage], [storage, lifeSupport]]) {
      expect(buildStationBuilding({ ...station, buildings }, AT, order, rules)).toEqual({
        ok: false,
        refusal: {
          code: 'prerequisite_not_met',
          requirement: { buildingId: 'life_support', level: 1 },
          currentLevel: 0,
        },
      })
    }
  })

  it('refuses a build while a construction or an upgrade runs (D4)', () => {
    const upgrading: StationBuildingState = {
      ...storage,
      upgrade: { startedAt: 0, finishAt: AT + 1 },
    }

    expect(
      buildStationBuilding({ ...station, buildings: [upgrading] }, AT, reactorOrder, rules),
    ).toEqual({
      ok: false,
      refusal: { code: 'construction_queue_full', slots: 1 },
    })
  })

  it('reports a prerequisite before a full queue', () => {
    const upgrading: StationBuildingState = {
      ...storage,
      upgrade: { startedAt: 0, finishAt: AT + 1 },
    }
    const result = buildStationBuilding(
      { ...station, buildings: [upgrading] },
      AT,
      {
        ...reactorOrder,
        buildingType: 'refinery',
        definition: refinery,
      },
      rules,
    )

    expect(result.ok ? null : result.refusal.code).toBe('prerequisite_not_met')
  })

  it('refuses a station that cannot pay, with the units missing of each resource', () => {
    const poor = {
      ...station,
      inventory: quantityMap([
        ['metals', 79],
        ['carbon_materials', 20],
      ]),
    }

    expect(buildStationBuilding(poor, AT, reactorOrder, rules)).toEqual({
      ok: false,
      refusal: { code: 'insufficient_resources', missing: { metals: 1, conductors: 30 } },
    })
  })

  it('throws invalid_level for a definition whose max_level is below 1', () => {
    expectDomainError(
      () =>
        buildStationBuilding(
          station,
          AT,
          {
            ...reactorOrder,
            definition: { ...fusionReactor, max_level: 0 },
          },
          rules,
        ),
      'invalid_level',
    )
  })

  it('never takes more than the station holds, and takes exactly the cost when it builds', async () => {
    const amount = fc.integer({ min: 0, max: 200 })
    await fc.assert(
      fc.property(amount, amount, amount, (metals, conductors, carbon) => {
        const inventory = quantityMap([
          ['metals', metals],
          ['conductors', conductors],
          ['carbon_materials', carbon],
        ])
        const result = buildStationBuilding({ ...station, inventory }, AT, reactorOrder, rules)
        const cost = constructionCost(fusionReactor, 1)
        const affordable = Object.keys(resourceShortfall(inventory, cost)).length === 0

        expect(result.ok).toBe(affordable)
        if (result.ok) {
          for (const [resourceKey, price] of Object.entries(cost)) {
            expect(result.state.inventory.get(resourceKey)).toBe(
              (inventory.get(resourceKey) ?? 0) - price,
            )
          }
          expect(result.building.upgrade?.finishAt).toBe(
            AT + constructionDurationMs(fusionReactor, 1),
          )
        }
      }),
    )
  })
})
