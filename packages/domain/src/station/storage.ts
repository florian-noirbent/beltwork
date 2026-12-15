import type { DeepReadonly, LevelScaling } from '@beltwork/game-config'
import { evaluateStat } from '../buildings/level-scaling.js'
import type { StationBuildingState, StationInventory } from './state.js'

/** Cubic centimetres in one cubic metre: config gives volumes in m3, storage counts in cm3. */
export const CUBIC_CENTIMETRES_PER_CUBIC_METRE = 1_000_000

/**
 * How far a capacity in cm3 may lie below a whole number and still count as that whole number. A
 * stat such as `60 * 1.1 ^ 3` has no exact binary form, so its product with
 * {@link CUBIC_CENTIMETRES_PER_CUBIC_METRE} can miss the whole number by a tiny amount, and rounding
 * down would then lose a whole cm3.
 */
const WHOLE_CM3_TOLERANCE = 1e-6

/**
 * The storage rules of ADR-0007, section 8, in the shape the simulation reads: the room each unit
 * takes and the buildings that give a station its capacity. They are part of `StationRules`.
 */
export interface StorageRules {
  /**
   * Volume of one unit of each resource, in whole cubic centimetres, by resource key: the
   * resource's `base_volume_m3`. A resource without an entry takes no room. Config gives every
   * resource of `resources.json` a volume, so only an inventory row of a resource that the config
   * no longer defines has none.
   */
  readonly volumesCm3: ReadonlyMap<string, number>
  /**
   * The `level_scaling` entry of the capacity stat (`station_constraints.storage_capacity_stat`,
   * in m3) of each building type that scales it, by building type. Today only storage does.
   */
  readonly capacityScaling: ReadonlyMap<string, DeepReadonly<LevelScaling>>
}

/**
 * A volume in cubic metres as whole cubic centimetres, rounded down (ADR-0007, section 3). A value
 * within {@link WHOLE_CM3_TOLERANCE} of a whole number of cm3 counts as that whole number.
 *
 * @example
 * cubicMetresToWholeCm3(60) // 60_000_000
 * cubicMetresToWholeCm3(0.0000015) // 1
 *
 * @param volumeM3 A volume in cubic metres.
 * @returns Whole cubic centimetres, at least 0.
 */
export function cubicMetresToWholeCm3(volumeM3: number): number {
  const cm3 = volumeM3 * CUBIC_CENTIMETRES_PER_CUBIC_METRE
  const nearest = Math.round(cm3)
  const whole = Math.abs(cm3 - nearest) <= WHOLE_CM3_TOLERANCE ? nearest : Math.floor(cm3)
  return Math.max(0, whole)
}

/**
 * The storage capacity that one building gives, in whole cubic centimetres (ADR-0007, section 8):
 * the capacity stat at its level, rounded down to whole cm3, for a built building whose type scales
 * it, and 0 otherwise. A building under construction (level 0) does not exist for the station
 * rules (ADR-0007, section 2), so it gives none. A building whose upgrade is running counts at its
 * current level.
 *
 * @example
 * buildingCapacityCm3({ buildingType: 'storage', level: 3 }, rules.storage) // 140_000_000
 * buildingCapacityCm3({ buildingType: 'storage', level: 0 }, rules.storage) // 0, under construction
 *
 * @param building A building of the station, or any value with its type and level.
 * @param storage The storage rules.
 * @returns Whole cubic centimetres, at least 0.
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

/**
 * The storage capacity of a station in whole cubic centimetres (ADR-0007, section 8): the capacity
 * of every building ({@link buildingCapacityCm3}) added up. A station without a built building
 * that scales the capacity stat has a capacity of 0.
 *
 * @example
 * // Storage at level 1 (60 m3) and level 3 (60 + 2 * 40 m3).
 * storageCapacityCm3([storageAtLevel1], rules.storage) // 60_000_000
 * storageCapacityCm3([storageAtLevel3], rules.storage) // 140_000_000
 *
 * @param buildings The station's buildings.
 * @param storage The storage rules.
 * @returns Whole cubic centimetres, at least 0.
 */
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

/**
 * The volume of one unit of a resource in whole cubic centimetres, 0 for a resource the rules do
 * not know.
 *
 * @param resourceKey Resource id in `resources.json`.
 * @param storage The storage rules.
 * @returns Whole cubic centimetres.
 */
export function unitVolumeCm3(resourceKey: string, storage: StorageRules): number {
  return storage.volumesCm3.get(resourceKey) ?? 0
}

/**
 * The storage use of an inventory in cubic centimetres (ADR-0007, section 8): the sum of
 * `amount * volume` over its rows. Only what the inventory holds counts: cargo on its way, inputs
 * held by a running cycle and a consumption remainder do not. The sum is exact while it stays
 * below 2^53 cm3 (about 9 billion m3); {@link exceedsCapacity} compares without that bound.
 *
 * @example
 * // 40 000 metals of 800 cm3 and 28 010 water of 1 000 cm3.
 * storageUseCm3(inventory, rules.storage) // 60_010_000
 *
 * @param inventory The station's inventory.
 * @param storage The storage rules.
 * @returns Cubic centimetres.
 */
export function storageUseCm3(inventory: StationInventory, storage: StorageRules): number {
  let use = 0
  for (const [resourceKey, amount] of inventory) {
    use += amount * unitVolumeCm3(resourceKey, storage)
  }
  return use
}

/**
 * Whether units of resources need more room than a capacity: `sum(amounts[i] * volumes[i]) >
 * capacity`. Exactly full is not over. The sum stops as soon as it passes the capacity, so the
 * answer is exact for any amounts and volumes that are whole numbers in the safe integer range,
 * however large their products: every partial sum that the comparison reads is exact, or already
 * above the capacity.
 *
 * @param amounts Whole units held of each resource.
 * @param volumesCm3 Whole cm3 of one unit of each resource, at the same index as its amount.
 * @param capacityCm3 The capacity in whole cm3.
 * @returns `true` when the units do not fit.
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
 * Whether a station is over capacity (ADR-0007, section 8): its storage use is above its storage
 * capacity. Exactly full is not over. While a station is over capacity, a factory cycle does not
 * start (the job is `blocked` with `storage_full`) and a mining launch is refused with
 * `storage_full`. Nothing that arrives is ever reduced: cargo and cycle outputs are added in full,
 * even above capacity.
 *
 * @example
 * isStationOverCapacity(stationWithoutStorage, rules) // true as soon as it holds one unit
 *
 * @param state The station, or any value with its buildings and inventory.
 * @param rules The station rules, or any value with their storage rules.
 * @returns `true` when the station is over capacity.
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
