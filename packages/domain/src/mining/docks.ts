import type { DeepReadonly, LevelScaling, SteppedLevelScaling } from '@beltwork/game-config'
import { findBuiltStationBuilding, type StationState } from '../station/state.js'
import { miningRateMultiplierForLevel } from './rate.js'
import { miningRigCapacityForLevel } from './rig-capacity.js'
import { miningRigCargoForLevel } from './rig-cargo.js'

/** The rig of the mining docks and what their level changes. */
export interface MiningDocksRules {
  readonly buildingType: string
  readonly moveSpeedUnitsPerMin: number
  readonly miningSpeedUnitsPerMin: number
  /** Read it with `miningRigCapacityForLevel`. */
  readonly rigSlotScaling: DeepReadonly<SteppedLevelScaling>
  /** Read it with `miningRateMultiplierForLevel`. */
  readonly miningRateScaling: DeepReadonly<LevelScaling>
  /** Read it with `miningRigCargoForLevel`. */
  readonly rigCargoScaling: DeepReadonly<LevelScaling>
}

/** What a launch reads of the config. */
export interface MiningLaunchRules {
  /** By asteroid template. */
  readonly yieldMultipliers: ReadonlyMap<string, number>
  /** `null` when the config has no building with a rig. */
  readonly docks: MiningDocksRules | null
}

export interface MiningDocksCapacity {
  /** Rigs the station can have out at once. */
  readonly rigSlots: number
  readonly rateMultiplier: number
  /** The most units a rig launched now carries home. */
  readonly cargoUnits: number
}

/** `null` without built docks. */
export function miningDocksCapacity(
  station: StationState,
  docksRules: Pick<
    MiningDocksRules,
    'buildingType' | 'rigSlotScaling' | 'miningRateScaling' | 'rigCargoScaling'
  >,
): MiningDocksCapacity | null {
  const docks = findBuiltStationBuilding(station, docksRules.buildingType)
  return docks
    ? {
        rigSlots: miningRigCapacityForLevel(docks.level, docksRules.rigSlotScaling),
        rateMultiplier: miningRateMultiplierForLevel(docks.level, docksRules.miningRateScaling),
        cargoUnits: miningRigCargoForLevel(docks.level, docksRules.rigCargoScaling),
      }
    : null
}
