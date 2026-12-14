import { parseGameCatalog, type RawGameConfig } from '@beltwork/game-config'
import { defaultGameConfigDir, readGameConfigFiles } from '@beltwork/game-config/loader'
import { describe, expect, it } from 'vitest'
import { testGameCatalog } from '../test/testGameConfig.js'
import {
  asteroidCompositionForTemplate,
  MINING_DOCKS_BUILDING_ID,
  miningDockRigConfig,
  miningRigCapacityForLevel,
  type MiningDockRigConfig,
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
  it('reads the mining docks rig and rig slot scaling from the catalog', () => {
    const docks = testGameCatalog.buildingsById.get(MINING_DOCKS_BUILDING_ID)
    const rigSlotStat = testGameCatalog.config.asteroids.mining_rules.rig_slot_stat
    const slotScaling = docks?.level_scaling.find((scaling) => scaling.stat === rigSlotStat)
    if (!docks?.operational_rules?.rig || !slotScaling || !('add_value' in slotScaling)) {
      throw new Error('the repository config must define the mining docks rig and rig slots')
    }

    expect(miningDockRigConfig(testGameCatalog)).toEqual({
      cargoUnits: docks.operational_rules.rig.cargo_units,
      moveSpeedUnitsPerMin: docks.operational_rules.rig.move_speed_units_per_min,
      miningSpeedUnitsPerMin: docks.operational_rules.rig.mining_speed_units_per_min,
      maxActiveRigsBase: slotScaling.base,
      maxActiveRigsAddEveryNLevels: slotScaling.per_level_add_every_n_levels,
      maxActiveRigsAddValue: slotScaling.add_value,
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
        file.buildings[docksIndex].level_scaling = [
          { stat: rigSlotStat, base: 1, per_level_add: 1 },
        ]
      }),
    )
    expect(() => miningDockRigConfig(catalog)).toThrow(
      `buildings.json at buildings[${docksIndex}].level_scaling: building "${MINING_DOCKS_BUILDING_ID}" must scale "${rigSlotStat}"`,
    )
  })
})

describe('miningRigCapacityForLevel', () => {
  const config: MiningDockRigConfig = {
    cargoUnits: 10,
    moveSpeedUnitsPerMin: 1,
    miningSpeedUnitsPerMin: 1,
    maxActiveRigsBase: 2,
    maxActiveRigsAddEveryNLevels: 3,
    maxActiveRigsAddValue: 2,
  }

  it('adds add_value rigs once every n levels above level 1', () => {
    expect([1, 2, 3, 4, 5, 6, 7].map((level) => miningRigCapacityForLevel(level, config))).toEqual([
      2, 2, 2, 4, 4, 4, 6,
    ])
  })

  it('treats levels below 1 as level 1 and rounds fractional levels down', () => {
    expect(miningRigCapacityForLevel(0, config)).toBe(2)
    expect(miningRigCapacityForLevel(4.9, config)).toBe(4)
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
