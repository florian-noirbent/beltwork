import * as fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { constructionCost } from '../../construction/level-cost.js'
import { expectDomainError } from '../../test-support/expect-domain-error.js'
import { quantityMap } from '../../test-support/quantity-map.js'
import { testStationRules as rules } from '../../test-support/station-rules.js'
import type { FactoryJob } from '../factory.js'
import { assertStationState, type StationBuildingState, type StationState } from '../state.js'
import { buildStationBuilding, type BuildingConstruction } from './build.js'
import { cancelStationConstruction } from './cancel.js'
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

const definitions: ReadonlyMap<string, BuildingConstruction> = new Map([
  ['storage', storageDefinition],
  ['life_support', lifeSupportDefinition],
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

/** Life support under construction in slot 3, ordered at 0. */
const lifeSupportConstructing: StationBuildingState = {
  id: 'b-life',
  buildingType: 'life_support',
  slotIndex: 3,
  level: 0,
  upgrade: { startedAt: 0, finishAt: 140_000 },
  job: null,
}

const station: StationState = {
  id: 'station-1',
  playerId: 'player-1',
  position: { x: 0, y: 0 },
  course: null,
  lastSimulatedAt: AT,
  buildings: [storage, lifeSupportConstructing],
  inventory: quantityMap([
    ['metals', 10],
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

describe('cancelStationConstruction', () => {
  it('removes a building under construction, freeing its slot, and gives the cost of level 1 back', () => {
    const result = cancelStationConstruction(station, AT, 'b-life', definitions)

    // Life support level 1 costs 35 metals, 20 conductors and 80 water.
    expect(result).toEqual({
      ok: true,
      cancelled: 'construction',
      level: 1,
      refund: { metals: 35, conductors: 20, water: 80 },
      state: {
        ...station,
        buildings: [storage],
        inventory: quantityMap([
          ['metals', 45],
          ['water', 87],
          ['conductors', 20],
        ]),
      },
    })
    if (result.ok) {
      expect(() => assertStationState(result.state)).not.toThrow()
    }
  })

  it('ends a running upgrade, keeping the level and the factory job, and gives the cost of the next level back', () => {
    const job: FactoryJob = {
      status: 'blocked',
      blockedReason: 'missing_inputs',
      blueprintId: 'refine_metal_plates',
      targetCycles: null,
      cyclesCompleted: 0,
      outputRemainders: new Map(),
    }
    const upgrading: StationBuildingState = {
      ...storage,
      level: 3,
      upgrade: { startedAt: 0, finishAt: AT + 1 },
      job,
    }

    const result = cancelStationConstruction(
      { ...station, buildings: [upgrading] },
      AT,
      'b-storage',
      definitions,
    )

    // Storage level 4: 50 * 1.55^3 = 186.19 metals and 25 * 1.55^3 = 93.10 carbon materials,
    // rounded up.
    expect(result).toEqual({
      ok: true,
      cancelled: 'upgrade',
      level: 4,
      refund: { metals: 187, carbon_materials: 94 },
      state: {
        ...station,
        buildings: [{ ...storage, level: 3, upgrade: null, job }],
        inventory: quantityMap([
          ['metals', 197],
          ['water', 7],
          ['carbon_materials', 94],
        ]),
      },
    })
  })

  it('does not change the state it is given', () => {
    const inventoryBefore = new Map(station.inventory)
    cancelStationConstruction(station, AT, 'b-life', definitions)

    expect(station.buildings).toEqual([storage, lifeSupportConstructing])
    expect(station.inventory).toEqual(inventoryBefore)
  })

  it('refuses a building the station does not have', () => {
    expect(cancelStationConstruction(station, AT, 'b-other', definitions)).toEqual({
      ok: false,
      refusal: { code: 'building_not_found' },
    })
  })

  it('refuses a building that runs no construction or upgrade', () => {
    expect(cancelStationConstruction(station, AT, 'b-storage', definitions)).toEqual({
      ok: false,
      refusal: { code: 'construction_not_running' },
    })
  })

  it('throws invalid_station_state for a job that finished by the settle instant', () => {
    expectDomainError(
      () => cancelStationConstruction(station, 140_000, 'b-life', definitions),
      'invalid_station_state',
    )
  })

  it('throws invalid_station_state for a building whose type has no definition', () => {
    expectDomainError(
      () => cancelStationConstruction(station, AT, 'b-life', new Map()),
      'invalid_station_state',
    )
  })

  it('undoes a build: cancelling right after it gives back the station it was given', async () => {
    const cost = constructionCost(lifeSupportDefinition, 1)
    const extra = fc.integer({ min: 0, max: 200 })
    await fc.assert(
      fc.property(extra, extra, extra, (metals, conductors, water) => {
        const before: StationState = {
          ...station,
          buildings: [storage],
          inventory: quantityMap([
            ['metals', (cost.metals ?? 0) + metals],
            ['conductors', (cost.conductors ?? 0) + conductors],
            ['water', (cost.water ?? 0) + water],
          ]),
        }
        const built = buildStationBuilding(
          before,
          AT,
          {
            id: 'b-life',
            buildingType: 'life_support',
            slotIndex: 3,
            definition: lifeSupportDefinition,
          },
          rules,
        )
        expect(built.ok).toBe(true)
        if (!built.ok) {
          return
        }

        const cancelled = cancelStationConstruction(built.state, AT, 'b-life', definitions)

        expect(cancelled).toMatchObject({ ok: true, refund: built.cost })
        expect(cancelled.ok && cancelled.state).toEqual(before)
      }),
    )
  })

  it('undoes an upgrade: the refund equals the debit at every level', async () => {
    const extra = fc.integer({ min: 0, max: 200 })
    const level = fc.integer({ min: 1, max: storageDefinition.max_level - 1 })
    await fc.assert(
      fc.property(extra, extra, level, (metals, carbon, currentLevel) => {
        const cost = constructionCost(storageDefinition, currentLevel + 1)
        const before: StationState = {
          ...station,
          buildings: [{ ...storage, level: currentLevel }],
          inventory: quantityMap([
            ['metals', (cost.metals ?? 0) + metals],
            ['carbon_materials', (cost.carbon_materials ?? 0) + carbon],
          ]),
        }
        const upgraded = upgradeStationBuilding(before, AT, 'b-storage', definitions, rules)
        expect(upgraded.ok).toBe(true)
        if (!upgraded.ok) {
          return
        }

        const cancelled = cancelStationConstruction(
          upgraded.state,
          AT + 1,
          'b-storage',
          definitions,
        )

        expect(cancelled).toMatchObject({ ok: true, level: upgraded.level, refund: upgraded.cost })
        expect(cancelled.ok && cancelled.state).toEqual(before)
      }),
    )
  })
})
