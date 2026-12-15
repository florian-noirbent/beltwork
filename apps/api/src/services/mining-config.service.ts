import {
  findBuiltStationBuilding,
  findLevelScaling,
  miningRateMultiplierForLevel,
  miningRigCapacityForLevel,
  type StationState,
} from '@beltwork/domain'
import {
  GAME_CONFIG_FILES,
  GameConfigError,
  type AsteroidComposition,
  type DeepReadonly,
  type GameCatalog,
  type LevelScaling,
  type SteppedLevelScaling,
} from '@beltwork/game-config'

/** Building whose rig rules and level scaling drive mining. */
export const MINING_DOCKS_BUILDING_ID = 'mining_docks'

export type MiningDockRigConfig = {
  cargoUnits: number
  moveSpeedUnitsPerMin: number
  miningSpeedUnitsPerMin: number
  /**
   * The docks' `level_scaling` entry for the rig slot stat, in the stepped form. Read it with
   * `miningRigCapacityForLevel` of `@beltwork/domain`.
   */
  rigSlotScaling: DeepReadonly<SteppedLevelScaling>
  /**
   * The docks' `level_scaling` entry for the mining rate stat (named by `asteroids.json`
   * `mining_rules.mining_rate_stat`). Read it with `miningRateMultiplierForLevel` of
   * `@beltwork/domain`.
   */
  miningRateScaling: DeepReadonly<LevelScaling>
}

function miningConfigError(path: PropertyKey[], message: string): GameConfigError {
  return new GameConfigError([{ file: GAME_CONFIG_FILES.buildings.fileName, path, message }])
}

/**
 * Reads the mining rig settings from the catalog: the rig of the mining docks, its rig slot stat
 * (named by `asteroids.json` `mining_rules.rig_slot_stat`), which must use stepped scaling, and
 * its mining rate stat (named by `mining_rules.mining_rate_stat`), in any growth form. The rate
 * stat must be finite and above 0 at every level of the docks: a launch stores the rate it gives,
 * and an operation's mining rate is greater than zero (`assertMiningOperation`).
 *
 * The API calls it once at boot, in `loadApiGameConfig`, so that a catalog without these
 * settings stops the process; services read the result from `AppServices.miningDockRig`.
 *
 * @param catalog Validated game catalog.
 * @returns Rig speeds, cargo, slot scaling and rate scaling.
 * @throws GameConfigError when the mining docks, their rig, their rig slot scaling or their mining
 *   rate scaling is missing, or when the rate stat is not above 0 at some level.
 */
export function miningDockRigConfig(catalog: GameCatalog): MiningDockRigConfig {
  const buildings = catalog.config.buildings.buildings
  const docksIndex = buildings.findIndex((building) => building.id === MINING_DOCKS_BUILDING_ID)
  const docks = buildings[docksIndex]
  if (!docks) {
    throw miningConfigError(['buildings'], `building "${MINING_DOCKS_BUILDING_ID}" is required`)
  }

  const rig = docks.operational_rules?.rig
  if (!rig) {
    throw miningConfigError(
      ['buildings', docksIndex, 'operational_rules', 'rig'],
      `building "${MINING_DOCKS_BUILDING_ID}" must define a rig`,
    )
  }

  const rigSlotStat = catalog.config.asteroids.mining_rules.rig_slot_stat
  const slotScaling = findLevelScaling(docks.level_scaling, rigSlotStat)
  if (!slotScaling || !('per_level_add_every_n_levels' in slotScaling)) {
    throw miningConfigError(
      ['buildings', docksIndex, 'level_scaling'],
      `building "${MINING_DOCKS_BUILDING_ID}" must scale "${rigSlotStat}" (asteroids.json mining_rules.rig_slot_stat) with per_level_add_every_n_levels and add_value`,
    )
  }

  const miningRateStat = catalog.config.asteroids.mining_rules.mining_rate_stat
  const rateScaling = findLevelScaling(docks.level_scaling, miningRateStat)
  if (!rateScaling) {
    throw miningConfigError(
      ['buildings', docksIndex, 'level_scaling'],
      `building "${MINING_DOCKS_BUILDING_ID}" must scale "${miningRateStat}" (asteroids.json mining_rules.mining_rate_stat)`,
    )
  }
  for (let level = 1; level <= docks.max_level; level += 1) {
    const multiplier = miningRateMultiplierForLevel(level, rateScaling)
    if (!Number.isFinite(multiplier) || multiplier <= 0) {
      throw miningConfigError(
        ['buildings', docksIndex, 'level_scaling'],
        `building "${MINING_DOCKS_BUILDING_ID}" must scale "${miningRateStat}" to a finite value above 0 at every level, got ${multiplier} at level ${level}`,
      )
    }
  }

  return {
    cargoUnits: rig.cargo_units,
    moveSpeedUnitsPerMin: rig.move_speed_units_per_min,
    miningSpeedUnitsPerMin: rig.mining_speed_units_per_min,
    rigSlotScaling: slotScaling,
    miningRateScaling: rateScaling,
  }
}

/** What the built mining docks of a station give its mining, at their level. */
export type MiningDocksCapacity = {
  /** Rigs the station can have out at once (`miningRigCapacityForLevel`). */
  readonly rigSlots: number
  /** The docks' mining rate multiplier (`miningRateMultiplierForLevel`). */
  readonly rateMultiplier: number
}

/**
 * Reads what a station's mining docks give at their level: rig slots and the mining rate
 * multiplier. The launch, its snapshot and the station snapshot read them here, so they agree.
 *
 * @param station The station.
 * @param rigConfig Rig settings, for the slot and rate scaling.
 * @returns The capacity of the built docks, or `null` without docks or while they are under
 *   construction.
 */
export function miningDocksCapacity(
  station: StationState,
  rigConfig: Pick<MiningDockRigConfig, 'rigSlotScaling' | 'miningRateScaling'>,
): MiningDocksCapacity | null {
  const docks = findBuiltStationBuilding(station, MINING_DOCKS_BUILDING_ID)
  return docks
    ? {
        rigSlots: miningRigCapacityForLevel(docks.level, rigConfig.rigSlotScaling),
        rateMultiplier: miningRateMultiplierForLevel(docks.level, rigConfig.miningRateScaling),
      }
    : null
}

/**
 * Looks up the yield multiplier of an asteroid template.
 *
 * @param catalog Validated game catalog.
 * @param templateId Template id stored on the asteroid row.
 * @returns The template's `yield_multiplier`, or `null` for a template that is not in the config.
 */
export function asteroidYieldMultiplierForTemplate(
  catalog: GameCatalog,
  templateId: string,
): number | null {
  return catalog.asteroidTemplatesById.get(templateId)?.yield_multiplier ?? null
}

/**
 * Looks up the composition of an asteroid template.
 *
 * @param catalog Validated game catalog.
 * @param templateId Template id stored on the asteroid row.
 * @returns Resource fractions, or `undefined` for a template that is not in the config.
 */
export function asteroidCompositionForTemplate(
  catalog: GameCatalog,
  templateId: string,
): DeepReadonly<AsteroidComposition> | undefined {
  return catalog.asteroidTemplatesById.get(templateId)?.composition
}
