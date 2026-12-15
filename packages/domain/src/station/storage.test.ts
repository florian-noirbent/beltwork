import { describe, expect, it } from 'vitest'
import { factoryBuilding, storageBuilding } from '../test-support/factory-jobs.js'
import { quantityMap } from '../test-support/quantity-map.js'
import { testStationRules as rules } from '../test-support/station-rules.js'
import type { StationBuildingState } from './state.js'
import {
  buildingCapacityCm3,
  cubicMetresToWholeCm3,
  exceedsCapacity,
  isStationOverCapacity,
  storageCapacityCm3,
  storageUseCm3,
  unitVolumeCm3,
  type StorageRules,
} from './storage.js'

const refinery = factoryBuilding('refinery', 3, 2, null)

function station(buildings: readonly StationBuildingState[], inventory: Record<string, number>) {
  return { buildings, inventory: quantityMap(Object.entries(inventory)) }
}

describe('cubicMetresToWholeCm3', () => {
  it.each([
    [60, 60_000_000],
    [0.001, 1_000],
    [0.0007, 700],
    [0.0012, 1_200],
    [60 * 1.1 ** 3, 79_860_000],
    [0.0000015, 1],
    [0, 0],
    [-1, 0],
  ])('turns %s m3 into %i cm3', (m3, cm3) => {
    expect(cubicMetresToWholeCm3(m3)).toBe(cm3)
  })
})

describe('storageCapacityCm3', () => {
  it('is 0 without a building that scales the capacity stat', () => {
    expect(storageCapacityCm3([], rules.storage)).toBe(0)
    expect(storageCapacityCm3([refinery], rules.storage)).toBe(0)
  })

  it.each([
    [1, 60_000_000],
    [2, 100_000_000],
    [10, 420_000_000],
  ])('is the stat of storage at level %i, in cm3', (level, capacity) => {
    expect(storageCapacityCm3([refinery, storageBuilding(9, level)], rules.storage)).toBe(capacity)
  })

  it('gives no capacity for a storage under construction', () => {
    const constructing = { ...storageBuilding(9, 0), upgrade: { startedAt: 0, finishAt: 60_000 } }
    expect(storageCapacityCm3([constructing], rules.storage)).toBe(0)
    expect(buildingCapacityCm3(constructing, rules.storage)).toBe(0)
  })

  it('counts a storage whose upgrade is running at its current level', () => {
    const upgrading = { ...storageBuilding(9, 1), upgrade: { startedAt: 0, finishAt: 60_000 } }
    expect(storageCapacityCm3([upgrading], rules.storage)).toBe(60_000_000)
  })

  it('adds up the stat of every building that scales it, each rounded down', () => {
    const storage: StorageRules = {
      volumesCm3: new Map(),
      capacityScaling: new Map([
        ['storage', { stat: 'capacity', base: 0.0000015, per_level_add: 0 }],
        ['refinery', { stat: 'capacity', base: 0.0000025, per_level_add: 0 }],
      ]),
    }
    expect(storageCapacityCm3([refinery, storageBuilding(9)], storage)).toBe(3)
  })
})

describe('storageUseCm3', () => {
  it('adds amount times volume over the inventory, with no room for an unknown resource', () => {
    const inventory = quantityMap([
      ['metals', 40_000],
      ['water', 28_010],
      ['retired_resource', 1_000],
    ])
    expect(unitVolumeCm3('retired_resource', rules.storage)).toBe(0)
    expect(storageUseCm3(inventory, rules.storage)).toBe(60_010_000)
  })
})

describe('exceedsCapacity', () => {
  it('is over only above the capacity: exactly full is not over', () => {
    expect(exceedsCapacity([3, 2], [100, 50], 400)).toBe(false)
    expect(exceedsCapacity([3, 2], [100, 50], 399)).toBe(true)
    expect(exceedsCapacity([], [], 0)).toBe(false)
    expect(exceedsCapacity([0], [100], 0)).toBe(false)
  })

  it('stays exact when a product leaves the safe integer range', () => {
    const huge = Number.MAX_SAFE_INTEGER
    expect(exceedsCapacity([huge, 1], [4_000, 1], Number.MAX_SAFE_INTEGER - 1)).toBe(true)
    expect(exceedsCapacity([1, huge], [0, 0], 0)).toBe(false)
  })
})

describe('isStationOverCapacity', () => {
  it('follows ADR-0007, example 3: 10 000 cm3 over, then exactly full', () => {
    expect(
      isStationOverCapacity(
        station([storageBuilding(9)], { metals: 40_000, water: 28_010 }),
        rules,
      ),
    ).toBe(true)
    expect(
      isStationOverCapacity(
        station([storageBuilding(9)], { metals: 40_000, water: 28_000 }),
        rules,
      ),
    ).toBe(false)
  })

  it('puts a station without storage over capacity as soon as it holds one unit with a volume', () => {
    expect(isStationOverCapacity(station([refinery], {}), rules)).toBe(false)
    expect(isStationOverCapacity(station([refinery], { metals: 0 }), rules)).toBe(false)
    expect(isStationOverCapacity(station([refinery], { retired_resource: 5 }), rules)).toBe(false)
    expect(isStationOverCapacity(station([refinery], { metals: 1 }), rules)).toBe(true)
  })
})
