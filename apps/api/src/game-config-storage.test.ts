import {
  isStationOverCapacity,
  storageCapacityCm3,
  storageUseCm3,
  toQuantity,
  type StationBuildingState,
  type StationRules,
} from '@beltwork/domain'
import type { GameCatalog } from '@beltwork/game-config'
import { beforeAll, describe, expect, it } from 'vitest'
import { loadApiGameConfig } from './game-config.js'

/**
 * The storage rules of `@beltwork/domain` built from the repository's `gameconfig/`. The domain
 * tests use fixed copies of the volumes and of the storage capacity, because the domain may not
 * load the config. These tests read the real files: a config change that moves the numbers of
 * worked example 3 of ADR-0007 fails here.
 */
describe('storage rules on the repository config', () => {
  let catalog: GameCatalog
  let rules: StationRules

  beforeAll(async () => {
    const config = await loadApiGameConfig()
    catalog = config.catalog
    rules = config.stationRules
  })

  function storageAt(level: number): StationBuildingState {
    return {
      id: 'b-storage',
      buildingType: 'storage',
      slotIndex: 2,
      level,
      upgrade: null,
      job: null,
    }
  }

  it('has the volume of every resource in whole cubic centimetres', () => {
    const resources = catalog.config.resources.resources
    expect([...rules.storage.volumesCm3.keys()].sort()).toEqual(
      resources.map((resource) => resource.id).sort(),
    )
    for (const resource of resources) {
      const volume = rules.storage.volumesCm3.get(resource.id)
      expect(Number.isSafeInteger(volume), resource.id).toBe(true)
      expect(volume, resource.id).toBeCloseTo(resource.base_volume_m3 * 1_000_000, 6)
    }
  })

  it('takes the capacity from the storage stat that station_constraints names', () => {
    expect(catalog.config.buildings.station_constraints.storage_capacity_stat).toBe(
      'inventory_capacity_m3',
    )
    expect([...rules.storage.capacityScaling.keys()]).toEqual(['storage'])
    expect(storageCapacityCm3([], rules.storage)).toBe(0)
    expect(storageCapacityCm3([storageAt(1)], rules.storage)).toBe(60_000_000)
    expect(storageCapacityCm3([storageAt(2)], rules.storage)).toBe(100_000_000)
  })

  it('gives the numbers of worked example 3 of ADR-0007', () => {
    const over = new Map([
      ['metals', toQuantity(40_000)],
      ['water', toQuantity(28_010)],
    ])
    const full = new Map([...over, ['water', toQuantity(28_000)]])

    expect(storageUseCm3(over, rules.storage)).toBe(60_010_000)
    expect(isStationOverCapacity({ buildings: [storageAt(1)], inventory: over }, rules)).toBe(true)
    expect(storageUseCm3(full, rules.storage)).toBe(60_000_000)
    expect(isStationOverCapacity({ buildings: [storageAt(1)], inventory: full }, rules)).toBe(false)
  })
})
