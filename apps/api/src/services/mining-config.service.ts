import {
  GAME_CONFIG_FILES,
  GameConfigError,
  type AsteroidComposition,
  type DeepReadonly,
  type GameCatalog,
} from '@beltwork/game-config'

/** Building whose rig rules and level scaling drive mining. */
export const MINING_DOCKS_BUILDING_ID = 'mining_docks'

export type MiningDockRigConfig = {
  cargoUnits: number
  moveSpeedUnitsPerMin: number
  miningSpeedUnitsPerMin: number
  maxActiveRigsBase: number
  maxActiveRigsAddEveryNLevels: number
  maxActiveRigsAddValue: number
}

function miningConfigError(path: PropertyKey[], message: string): GameConfigError {
  return new GameConfigError([{ file: GAME_CONFIG_FILES.buildings.fileName, path, message }])
}

/**
 * Reads the mining rig settings from the catalog: the rig of the mining docks, and its rig slot
 * stat (named by `asteroids.json` `mining_rules.rig_slot_stat`), which must use stepped scaling.
 *
 * The API calls it once at boot, in `loadApiGameConfig`, so that a catalog without these
 * settings stops the process; services read the result from `AppServices.miningDockRig`.
 *
 * @param catalog Validated game catalog.
 * @returns Rig speeds, cargo and slot scaling.
 * @throws GameConfigError when the mining docks, their rig or their rig slot scaling is missing.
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
  const slotScaling = docks.level_scaling.find((scaling) => scaling.stat === rigSlotStat)
  if (!slotScaling || !('per_level_add_every_n_levels' in slotScaling)) {
    throw miningConfigError(
      ['buildings', docksIndex, 'level_scaling'],
      `building "${MINING_DOCKS_BUILDING_ID}" must scale "${rigSlotStat}" (asteroids.json mining_rules.rig_slot_stat) with per_level_add_every_n_levels and add_value`,
    )
  }

  return {
    cargoUnits: rig.cargo_units,
    moveSpeedUnitsPerMin: rig.move_speed_units_per_min,
    miningSpeedUnitsPerMin: rig.mining_speed_units_per_min,
    maxActiveRigsBase: slotScaling.base,
    maxActiveRigsAddEveryNLevels: slotScaling.per_level_add_every_n_levels,
    maxActiveRigsAddValue: slotScaling.add_value,
  }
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

export function miningRigCapacityForLevel(level: number, config: MiningDockRigConfig): number {
  const normalizedLevel = Math.max(1, Math.floor(level))
  const additionalSteps = Math.floor((normalizedLevel - 1) / config.maxActiveRigsAddEveryNLevels)
  return config.maxActiveRigsBase + additionalSteps * config.maxActiveRigsAddValue
}

export function travelDurationMs(distanceUnits: number, moveSpeedUnitsPerMin: number): number {
  if (!Number.isFinite(distanceUnits) || distanceUnits <= 0) {
    return 0
  }

  return Math.max(0, Math.ceil((distanceUnits / moveSpeedUnitsPerMin) * 60_000))
}

export function miningDurationMs(quantityUnits: number, miningSpeedUnitsPerMin: number): number {
  if (!Number.isFinite(quantityUnits) || quantityUnits <= 0) {
    return 0
  }

  return Math.max(0, Math.ceil((quantityUnits / miningSpeedUnitsPerMin) * 60_000))
}

export function minedQuantityByElapsedMs(
  elapsedMs: number,
  quantityTarget: number,
  miningSpeedUnitsPerMin: number,
): number {
  if (quantityTarget <= 0 || elapsedMs <= 0) {
    return 0
  }

  const mined = Math.floor((elapsedMs / 60_000) * miningSpeedUnitsPerMin)
  return Math.max(0, Math.min(quantityTarget, mined))
}
