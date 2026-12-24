import type { DeepReadonly, LevelScaling } from '@beltwork/game-config'
import { evaluateStat } from '../buildings/level-scaling.js'
import type { StationBuildingState, StationInventory } from './state.js'

/** Config gives volumes in m3, storage counts in cm3. */
const CUBIC_CENTIMETRES_PER_CUBIC_METRE = 1_000_000

/**
 * A stat such as `60 * 1.1 ^ 3` has no exact binary form, so rounding its cm3 value down could lose
 * a whole cm3. A value this close below a whole number counts as that number.
 */
const WHOLE_CM3_TOLERANCE = 1e-6

export interface StorageRules {
  readonly volumesCm3: ReadonlyMap<string, number>
  /** The capacity stat in m3, by building type. */
  readonly capacityScaling: ReadonlyMap<string, DeepReadonly<LevelScaling>>
}

/** Rounded down, with {@link WHOLE_CM3_TOLERANCE}. */
export function cubicMetresToWholeCm3(volumeM3: number): number {
  const cm3 = volumeM3 * CUBIC_CENTIMETRES_PER_CUBIC_METRE
  const nearest = Math.round(cm3)
  const whole = Math.abs(cm3 - nearest) <= WHOLE_CM3_TOLERANCE ? nearest : Math.floor(cm3)
  return Math.max(0, whole)
}

/**
 * 0 for a building that is not built or does not scale the stat. One being upgraded counts at its
 * current level.
 */
export function buildingCapacityCm3(
  building: Pick<StationBuildingState, 'buildingType' | 'level'>,
  storage: StorageRules,
): number {
  const scaling = storage.capacityScaling.get(building.buildingType)
  if (building.level < 1 || scaling === undefined) {
    return 0
  }
  return cubicMetresToWholeCm3(evaluateStat(scaling, building.level))
}

export function storageCapacityCm3(
  buildings: readonly StationBuildingState[],
  storage: StorageRules,
): number {
  let capacity = 0
  for (const building of buildings) {
    capacity += buildingCapacityCm3(building, storage)
  }
  return capacity
}

/** 0 for a resource the rules do not know. */
export function unitVolumeCm3(resourceKey: string, storage: StorageRules): number {
  return storage.volumesCm3.get(resourceKey) ?? 0
}

/**
 * The sum of `amount * volume` (ADR-0007, section 8), exact below 2^53. Cargo on its way and the
 * inputs of a running cycle do not count.
 */
export function storageUseCm3(inventory: StationInventory, storage: StorageRules): number {
  let use = 0
  for (const [resourceKey, amount] of inventory) {
    use += amount * unitVolumeCm3(resourceKey, storage)
  }
  return use
}

/**
 * Exactly full is not over. The sum stops as soon as it passes the capacity, so the answer is exact
 * however large the products are.
 */
export function exceedsCapacity(
  amounts: readonly number[],
  volumesCm3: readonly number[],
  capacityCm3: number,
): boolean {
  let use = 0
  for (let index = 0; index < amounts.length; index += 1) {
    use += (amounts[index] ?? 0) * (volumesCm3[index] ?? 0)
    if (use > capacityCm3) {
      return true
    }
  }
  return false
}

/**
 * While a station is over capacity, no factory cycle starts and no rig launches, but nothing that
 * arrives is ever reduced (ADR-0007, section 8). Exactly full is not over.
 */
export function isStationOverCapacity(
  state: {
    readonly buildings: readonly StationBuildingState[]
    readonly inventory: StationInventory
  },
  rules: { readonly storage: StorageRules },
): boolean {
  const amounts: number[] = []
  const volumes: number[] = []
  for (const [resourceKey, amount] of state.inventory) {
    amounts.push(amount)
    volumes.push(unitVolumeCm3(resourceKey, rules.storage))
  }
  return exceedsCapacity(amounts, volumes, storageCapacityCm3(state.buildings, rules.storage))
}
