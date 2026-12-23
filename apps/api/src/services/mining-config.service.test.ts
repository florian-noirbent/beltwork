import type { StationState } from '@beltwork/domain'
import { parseGameCatalog, type RawGameConfig } from '@beltwork/game-config'
import { defaultGameConfigDir, readGameConfigFiles } from '@beltwork/game-config/loader'
import { describe, expect, it } from 'vitest'
import { testGameCatalog } from '../test/testGameConfig.js'
import {
  asteroidCompositionForTemplate,
  asteroidYieldMultiplierForTemplate,
  MINING_DOCKS_BUILDING_ID,
  miningDockRigConfig,
  miningDocksCapacity,
} from './mining-config.service.js'

type MutableBuildings = {
  buildings: Array<{ id: string; level_scaling: Array<Record<string, unknown>> }>
}

/** Real raw config files, with `buildings.json` changed by `edit`. */
async function rawConfigWithBuildings(edit: (file: MutableBuildings) => void) {
  const { raw } = await readGameConfigFiles(defaultGameConfigDir())
  edit(raw.buildings as MutableBuildings)
  return raw as RawGameConfig
}

describe('miningDockRigConfig', () => {
  it('reads the mining docks rig and its slot, rate and cargo scalings from the catalog', () => {
    const docks = testGameCatalog.buildingsById.get(MINING_DOCKS_BUILDING_ID)
    const {
      rig_slot_stat: rigSlotStat,
      mining_rate_stat: miningRateStat,
      rig_cargo_stat: rigCargoStat,
    } = testGameCatalog.config.asteroids.mining_rules
    const slotScaling = docks?.level_scaling.find((scaling) => scaling.stat === rigSlotStat)
    const rateScaling = docks?.level_scaling.find((scaling) => scaling.stat === miningRateStat)
    const cargoScaling = docks?.level_scaling.find((scaling) => scaling.stat === rigCargoStat)
    if (
      !docks?.operational_rules?.rig ||
      !slotScaling ||
      !('add_value' in slotScaling) ||
      !rateScaling ||
      !cargoScaling
    ) {
      throw new Error('the repository config must define the mining docks rig and its stats')
    }

    expect(miningDockRigConfig(testGameCatalog)).toEqual({
      moveSpeedUnitsPerMin: docks.operational_rules.rig.move_speed_units_per_min,
      miningSpeedUnitsPerMin: docks.operational_rules.rig.mining_speed_units_per_min,
      rigSlotScaling: slotScaling,
      miningRateScaling: rateScaling,
      rigCargoScaling: cargoScaling,
    })
  })

  it('fails with a config error when the rig slot stat does not use stepped scaling', async () => {
    const rigSlotStat = testGameCatalog.config.asteroids.mining_rules.rig_slot_stat
    let docksIndex = -1
    const catalog = parseGameCatalog(
      await rawConfigWithBuildings((file) => {
        docksIndex = file.buildings.findIndex(
          (building) => building.id === MINING_DOCKS_BUILDING_ID,
        )
        file.buildings[docksIndex].level_scaling = file.buildings[docksIndex].level_scaling.map(
          (scaling) =>
            scaling.stat === rigSlotStat
              ? { stat: rigSlotStat, base: 1, per_level_add: 1 }
              : scaling,
        )
      }),
    )
    expect(() => miningDockRigConfig(catalog)).toThrow(
      `buildings.json at buildings[${docksIndex}].level_scaling: building "${MINING_DOCKS_BUILDING_ID}" must scale "${rigSlotStat}"`,
    )
  })

  it('fails with a config error when the docks do not scale the mining rate stat', async () => {
    const miningRateStat = testGameCatalog.config.asteroids.mining_rules.mining_rate_stat
    let docksIndex = -1
    const catalog = parseGameCatalog(
      await rawConfigWithBuildings((file) => {
        docksIndex = file.buildings.findIndex(
          (building) => building.id === MINING_DOCKS_BUILDING_ID,
        )
        const docks = file.buildings[docksIndex]
        const rateScaling = docks.level_scaling.find((scaling) => scaling.stat === miningRateStat)
        docks.level_scaling = docks.level_scaling.filter((scaling) => scaling !== rateScaling)
        // Another building keeps the stat, so the config passes its own reference checks.
        const radiators = file.buildings.find((building) => building.id === 'radiators')
        radiators?.level_scaling.push(rateScaling ?? {})
      }),
    )
    expect(() => miningDockRigConfig(catalog)).toThrow(
      `buildings.json at buildings[${docksIndex}].level_scaling: building "${MINING_DOCKS_BUILDING_ID}" must scale "${miningRateStat}"`,
    )
  })

  it('fails with a config error when the mining rate stat is not above 0 at some level', async () => {
    const miningRateStat = testGameCatalog.config.asteroids.mining_rules.mining_rate_stat
    let docksIndex = -1
    const catalog = parseGameCatalog(
      await rawConfigWithBuildings((file) => {
        docksIndex = file.buildings.findIndex(
          (building) => building.id === MINING_DOCKS_BUILDING_ID,
        )
        // 1 at level 1, then 0.5 less per level: 0 at level 3.
        file.buildings[docksIndex].level_scaling = file.buildings[docksIndex].level_scaling.map(
          (scaling) =>
            scaling.stat === miningRateStat
              ? { stat: miningRateStat, base: 1, per_level_add: -0.5 }
              : scaling,
        )
      }),
    )
    expect(() => miningDockRigConfig(catalog)).toThrow(
      `buildings.json at buildings[${docksIndex}].level_scaling: building "${MINING_DOCKS_BUILDING_ID}" must scale "${miningRateStat}" to a finite value above 0 at every level, got 0 at level 3`,
    )
  })

  it('fails with a config error when the docks do not scale the rig cargo stat', async () => {
    const rigCargoStat = testGameCatalog.config.asteroids.mining_rules.rig_cargo_stat
    let docksIndex = -1
    const catalog = parseGameCatalog(
      await rawConfigWithBuildings((file) => {
        docksIndex = file.buildings.findIndex(
          (building) => building.id === MINING_DOCKS_BUILDING_ID,
        )
        const docks = file.buildings[docksIndex]
        const cargoScaling = docks.level_scaling.find((scaling) => scaling.stat === rigCargoStat)
        docks.level_scaling = docks.level_scaling.filter((scaling) => scaling !== cargoScaling)
        // Another building keeps the stat, so the config passes its own reference checks.
        const radiators = file.buildings.find((building) => building.id === 'radiators')
        radiators?.level_scaling.push(cargoScaling ?? {})
      }),
    )
    expect(() => miningDockRigConfig(catalog)).toThrow(
      `buildings.json at buildings[${docksIndex}].level_scaling: building "${MINING_DOCKS_BUILDING_ID}" must scale "${rigCargoStat}"`,
    )
  })

  it('fails with a config error when a rig carries less than one unit at some level', async () => {
    const rigCargoStat = testGameCatalog.config.asteroids.mining_rules.rig_cargo_stat
    let docksIndex = -1
    const catalog = parseGameCatalog(
      await rawConfigWithBuildings((file) => {
        docksIndex = file.buildings.findIndex(
          (building) => building.id === MINING_DOCKS_BUILDING_ID,
        )
        // 1 unit at level 1, then half a unit: a rig that brings home nothing.
        file.buildings[docksIndex].level_scaling = file.buildings[docksIndex].level_scaling.map(
          (scaling) =>
            scaling.stat === rigCargoStat
              ? { stat: rigCargoStat, base: 1, per_level_add: -0.5 }
              : scaling,
        )
      }),
    )
    expect(() => miningDockRigConfig(catalog)).toThrow(
      `buildings.json at buildings[${docksIndex}].level_scaling: building "${MINING_DOCKS_BUILDING_ID}" must scale "${rigCargoStat}" to at least 1 unit at every level, got 0 at level 2`,
    )
  })
})

describe('miningDocksCapacity', () => {
  const rigConfig = miningDockRigConfig(testGameCatalog)
  const station = (buildings: StationState['buildings']): StationState => ({
    id: 'station-1',
    playerId: 'player-1',
    position: { x: 0, y: 0 },
    lastSimulatedAt: 0,
    buildings,
    inventory: new Map(),
    tradeTrips: [],
    walletCredits: 0,
    transitCredits: 0,
    consumptionRemainders: new Map(),
    conditions: [],
    miningOperations: [],
  })
  const docks = (
    level: number,
    upgrade: { startedAt: number; finishAt: number } | null = null,
  ) => ({
    id: 'docks',
    buildingType: MINING_DOCKS_BUILDING_ID,
    slotIndex: 1,
    level,
    upgrade,
    job: null,
  })

  it('gives the rig slots, rate multiplier and rig cargo of the built docks at their level', () => {
    expect(miningDocksCapacity(station([docks(3)]), rigConfig)).toEqual({
      rigSlots: 2,
      rateMultiplier: 1.09 ** 2,
      cargoUnits: 350,
    })
  })

  it('gives nothing without docks or while they are under construction', () => {
    expect(miningDocksCapacity(station([]), rigConfig)).toBeNull()
    expect(
      miningDocksCapacity(station([docks(0, { startedAt: 0, finishAt: 1 })]), rigConfig),
    ).toBeNull()
  })
})

describe('asteroidYieldMultiplierForTemplate', () => {
  it('returns the template yield multiplier, or null for an unknown template', () => {
    expect(asteroidYieldMultiplierForTemplate(testGameCatalog, 'metal_rich')).toBe(1.15)
    expect(asteroidYieldMultiplierForTemplate(testGameCatalog, 'unknown')).toBeNull()
  })
})

describe('asteroidCompositionForTemplate', () => {
  it('returns the template composition, or undefined for an unknown template', () => {
    const [template] = testGameCatalog.config.asteroids.asteroid_templates
    if (!template) {
      throw new Error('the repository config must define an asteroid template')
    }
    expect(asteroidCompositionForTemplate(testGameCatalog, template.id)).toEqual(
      template.composition,
    )
    expect(asteroidCompositionForTemplate(testGameCatalog, 'unknown')).toBeUndefined()
  })
})
