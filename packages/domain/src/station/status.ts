import { allowedFactoryLevel } from '../construction/factory-gate.js'
import {
  stationEfficiency,
  stationSlowdownReason,
  type SlowdownReason,
  type StationEfficiency,
} from './efficiency.js'
import type { StationRules } from './rules.js'
import { stationBuildingLevels, type StationState } from './state.js'
import { isStationOverCapacity, storageCapacityCm3, storageUseCm3 } from './storage.js'
import { burnedResources, type BurnedResource } from './water.js'

interface StorageStatus {
  /** Capped at `Number.MAX_SAFE_INTEGER`. `overCapacity` is exact for any use. */
  readonly useCm3: number
  readonly capacityCm3: number
  /** Exactly full is not over. */
  readonly overCapacity: boolean
}

export interface StationStatus {
  readonly efficiency: StationEfficiency
  /** `null` at full speed. The reason of the factor that a cycle starting now gets. */
  readonly slowdownReason: SlowdownReason | null
  readonly storage: StorageStatus
  readonly burned: readonly BurnedResource[]
  readonly allowedFactoryLevel: number
}

export function stationStatus(station: StationState, rules: StationRules): StationStatus {
  const efficiency = stationEfficiency(station, rules)
  return {
    efficiency,
    slowdownReason: stationSlowdownReason(efficiency),
    storage: {
      // A sum that stays below 2^53 is exact, since every term is whole.
      useCm3: Math.min(storageUseCm3(station.inventory, rules.storage), Number.MAX_SAFE_INTEGER),
      capacityCm3: storageCapacityCm3(station.buildings, rules.storage),
      overCapacity: isStationOverCapacity(station, rules),
    },
    burned: burnedResources(station, rules),
    allowedFactoryLevel: allowedFactoryLevel(
      stationBuildingLevels(station),
      rules.lifeSupport.gateScaling,
    ),
  }
}
