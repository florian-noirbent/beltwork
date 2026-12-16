import { STATION_SLOT_COUNT } from '@beltwork/contracts'
import { stationRulesFromCatalog } from '@beltwork/domain'
import { GameConfigError } from '@beltwork/game-config'
import { defaultGameConfigDir } from '@beltwork/game-config/loader'
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { loadApiGameConfig } from './game-config.js'
import { MINING_DOCKS_BUILDING_ID, miningDockRigConfig } from './services/mining-config.service.js'

type BuildingsJson = {
  buildings: Array<{
    id: string
    power_rules: Record<string, unknown>
    heat_rules: Record<string, unknown>
    operational_rules?: Record<string, unknown>
  }>
}

describe('loadApiGameConfig', () => {
  let dir: string

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'beltwork-api-gameconfig-'))
    await cp(defaultGameConfigDir(), dir, { recursive: true })
  })

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true })
  })

  async function editBuildings(edit: (buildings: BuildingsJson) => void): Promise<void> {
    const file = join(dir, 'buildings.json')
    const buildings = JSON.parse(await readFile(file, 'utf8')) as BuildingsJson
    edit(buildings)
    await writeFile(file, JSON.stringify(buildings), 'utf8')
  }

  it('loads the repository config by default, with the rig and the station rules built once', async () => {
    const { catalog, miningDockRig, stationRules } = await loadApiGameConfig()
    expect(catalog.buildingsById.has(MINING_DOCKS_BUILDING_ID)).toBe(true)
    expect(miningDockRig).toEqual(miningDockRigConfig(catalog))
    expect(stationRules).toEqual(stationRulesFromCatalog(catalog))
  })

  it('rejects a config that fails validation, listing the issue', async () => {
    await editBuildings((buildings) => {
      buildings.buildings[0].id = 'Fusion Reactor'
    })

    await expect(loadApiGameConfig(dir)).rejects.toThrow(GameConfigError)
    await expect(loadApiGameConfig(dir)).rejects.toThrow(
      'buildings.json at buildings[0].id: must be a lowercase snake_case id',
    )
  })

  it('rejects a startup building outside the slots of a station', async () => {
    const file = join(dir, 'new-station.json')
    const newStation = JSON.parse(await readFile(file, 'utf8')) as {
      startup_buildings: Array<{ slot_index: number }>
    }
    newStation.startup_buildings = newStation.startup_buildings.map((building, index) =>
      index === 1 ? { ...building, slot_index: STATION_SLOT_COUNT + 1 } : building,
    )
    await writeFile(file, JSON.stringify(newStation), 'utf8')

    await expect(loadApiGameConfig(dir)).rejects.toThrow(
      `new-station.json at startup_buildings[1].slot_index: slot ${STATION_SLOT_COUNT + 1} is above the ${STATION_SLOT_COUNT} slots of a station`,
    )
  })

  it('rejects a valid config whose mining docks have no rig', async () => {
    let docksIndex = -1
    await editBuildings((buildings) => {
      docksIndex = buildings.buildings.findIndex(
        (building) => building.id === MINING_DOCKS_BUILDING_ID,
      )
      const docks = buildings.buildings[docksIndex]
      delete docks.operational_rules
      // Without a rig the docks are no rig dock: a valid config gives them no active draw or heat.
      delete docks.power_rules.active_kw
      delete docks.power_rules.active_kw_per_rig
      delete docks.power_rules.active_kw_scale_per_level
      delete docks.heat_rules.active_hps
      delete docks.heat_rules.active_hps_scale_per_level
    })

    await expect(loadApiGameConfig(dir)).rejects.toThrow(
      `buildings.json at buildings[${docksIndex}].operational_rules.rig: building "${MINING_DOCKS_BUILDING_ID}" must define a rig`,
    )
  })
})
