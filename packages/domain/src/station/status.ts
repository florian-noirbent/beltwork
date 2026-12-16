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

/**
 * The status of a station at the instant of its state (roadmap item `P4-06`): every figure of the
 * constraints of ADR-0007 that the player sees at all times (MVP acceptance criteria 9, 11 and 12),
 * computed by the same rules as the simulation. It is a read of the state: it changes nothing and
 * has no instant of its own.
 */

/** Storage use against capacity (ADR-0007, section 8). */
export interface StorageStatus {
  /**
   * The use of the inventory in whole cm3 (`storageUseCm3`), at most `Number.MAX_SAFE_INTEGER`: a
   * larger use, which a sum of numbers would not give exactly, is that bound. `overCapacity` is
   * exact for any use.
   */
  readonly useCm3: number
  /** The capacity in whole cm3 (`storageCapacityCm3`), 0 without built storage. */
  readonly capacityCm3: number
  /** Whether the use is above the capacity (`isStationOverCapacity`). Exactly full is not over. */
  readonly overCapacity: boolean
}

/** The status of a station: its constraint figures at one instant. */
export interface StationStatus {
  /** Power and heat balances, their factors, dry life support and the station factor. */
  readonly efficiency: StationEfficiency
  /**
   * Why the station runs below full speed (`stationSlowdownReason`), or `null` at full speed. It is
   * the reason of the factor that a cycle starting at this instant gets.
   */
  readonly slowdownReason: SlowdownReason | null
  /** Storage use against capacity. */
  readonly storage: StorageStatus
  /** Every resource that the station burns, in resource key order (`burnedResources`). */
  readonly burned: readonly BurnedResource[]
  /** The highest level that the life support gate allows a factory (`allowedFactoryLevel`). */
  readonly allowedFactoryLevel: number
}

/**
 * The status of a station at the instant of its state: its power and heat balances and factors,
 * whether life support is dry, the station efficiency factor and its slowdown reason (ADR-0007,
 * sections 4 to 7), its storage use and capacity (section 8), the resources it burns with their
 * dry instants (section 6), and the factory level that life support allows (`P4-05`).
 *
 * @example
 * // Row g of example 1 of ADR-0007.
 * stationStatus(station, rules)
 * // { efficiency: { powerPermille: 636, heatPermille: 882, stationPermille: 636, ... },
 * //   slowdownReason: 'low_power', storage: { ... }, burned: [{ resourceKey: 'water', ... }],
 * //   allowedFactoryLevel: 10 }
 *
 * @param station The station, settled to the instant of interest.
 * @param rules The station rules.
 * @returns The status.
 * @throws DomainError `invalid_station_state` when a running job's blueprint is one the rules do
 *   not run in the building (see `stationEfficiency`).
 */
export function stationStatus(station: StationState, rules: StationRules): StationStatus {
  const efficiency = stationEfficiency(station, rules)
  return {
    efficiency,
    slowdownReason: stationSlowdownReason(efficiency),
    storage: {
      // A sum that stays below 2^53 is exact, since every term is whole and at least 0.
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
