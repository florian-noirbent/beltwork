import { describe, expect, it } from 'vitest'
import buildingsConfig from '../../../../../gameconfig/buildings.json'
import newStationConfig from '../../../../../gameconfig/new-station.json'
import { showcaseEntities, showcaseStages, showcaseTraffic } from './showcaseStation'

const [firstDay, ...laterStages] = showcaseStages

describe('the example stations of the landing page', () => {
  it('starts with the buildings of a new station', () => {
    expect(
      firstDay.buildings.map(({ type, level, slotIndex }) => ({
        building_id: type,
        level,
        slot_index: slotIndex,
      })),
    ).toEqual(newStationConfig.startup_buildings)
  })

  it.each(laterStages)('shows every building of the game config: $label', ({ buildings }) => {
    expect(new Set(buildings.map((building) => building.type))).toEqual(
      new Set(buildingsConfig.buildings.filter(({ enabled }) => enabled).map(({ id }) => id)),
    )
  })

  it.each(showcaseStages)('uses the names, levels and slots of the game: $label', (stage) => {
    for (const { type, name, level } of stage.buildings) {
      const config = buildingsConfig.buildings.find((building) => building.id === type)
      expect(config?.name).toBe(name)
      expect(config?.icon).toBe(`bld_${type}`)
      expect(level).toBeLessThanOrEqual(config?.max_level ?? 0)
    }
    // Two buildings on one slot, or one outside the deck, would not show.
    const shown = showcaseEntities(stage).filter((entity) => entity.kind === 'building_slot')
    expect(shown).toHaveLength(stage.buildings.length)
  })

  it('ends with every building at its highest level', () => {
    for (const { type, level } of showcaseStages[showcaseStages.length - 1].buildings) {
      const config = buildingsConfig.buildings.find((building) => building.id === type)
      expect(level).toBe(config?.max_level)
    }
  })

  it('has a freighter only once the Trade Dock stands', () => {
    expect(showcaseStages.map((stage) => showcaseTraffic(stage).freighterCapacity)).toEqual([
      0, 1, 1,
    ])
  })
})
