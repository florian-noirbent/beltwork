import {
  findLevelScaling,
  miningRateMultiplierForLevel,
  miningRigCargoForLevel,
  type MiningDocksRules,
} from '@beltwork/domain'
import { GAME_CONFIG_FILES, GameConfigError, type GameCatalog } from '@beltwork/game-config'

export const MINING_DOCKS_BUILDING_ID = 'mining_docks'

function miningConfigError(path: PropertyKey[], message: string): GameConfigError {
  return new GameConfigError([{ file: GAME_CONFIG_FILES.buildings.fileName, path, message }])
}

/**
 * Throws for a catalog without valid mining settings, which stops the process at boot. The mining
 * rate must be above 0 and the rig cargo at least one unit at every level.
 */
export function miningDockRigConfig(catalog: GameCatalog): MiningDocksRules {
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

  const rigCargoStat = catalog.config.asteroids.mining_rules.rig_cargo_stat
  const cargoScaling = findLevelScaling(docks.level_scaling, rigCargoStat)
  if (!cargoScaling) {
    throw miningConfigError(
      ['buildings', docksIndex, 'level_scaling'],
      `building "${MINING_DOCKS_BUILDING_ID}" must scale "${rigCargoStat}" (asteroids.json mining_rules.rig_cargo_stat)`,
    )
  }
  for (let level = 1; level <= docks.max_level; level += 1) {
    const cargoUnits = miningRigCargoForLevel(level, cargoScaling)
    if (!Number.isSafeInteger(cargoUnits) || cargoUnits < 1) {
      throw miningConfigError(
        ['buildings', docksIndex, 'level_scaling'],
        `building "${MINING_DOCKS_BUILDING_ID}" must scale "${rigCargoStat}" to at least 1 unit at every level, got ${cargoUnits} at level ${level}`,
      )
    }
  }

  return {
    buildingType: MINING_DOCKS_BUILDING_ID,
    moveSpeedUnitsPerMin: rig.move_speed_units_per_min,
    miningSpeedUnitsPerMin: rig.mining_speed_units_per_min,
    rigSlotScaling: slotScaling,
    miningRateScaling: rateScaling,
    rigCargoScaling: cargoScaling,
  }
}
