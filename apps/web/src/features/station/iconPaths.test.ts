import { describe, expect, it } from 'vitest'
import {
  BUILDING_BASE_SCALE,
  buildingIconScale,
  cyclerFaction,
  getBuildingIcon,
  getAsteroidIconPath,
  getCyclerIconPath,
  getStationIconPath,
  hashId,
} from './iconPaths'

const none = new Set<string>()

describe('hashId', () => {
  it('is stable and spreads ids', () => {
    expect(hashId('abc')).toBe(hashId('abc'))
    expect(hashId('abc')).not.toBe(hashId('abd'))
    expect(hashId('')).toBe(0x811c9dc5)
  })
})

describe('getBuildingIcon', () => {
  const available = new Set(['buildings/bld_refinery_lv3', 'buildings/bld_refinery_lv7'])

  it('shows the base icon below the first stage, while constructing and without stage images', () => {
    expect(getBuildingIcon('bld_refinery', 2, available).iconPath).toBe(
      '/img/icons/buildings/bld_refinery.webp',
    )
    expect(getBuildingIcon('bld_refinery', 0, available).iconPath).toBe(
      '/img/icons/buildings/bld_refinery.webp',
    )
    expect(getBuildingIcon('bld_refinery', 9, none).iconPath).toBe(
      '/img/icons/buildings/bld_refinery.webp',
    )
  })

  it('shows the highest stage at or below the level whose image exists', () => {
    expect(getBuildingIcon('bld_refinery', 3, available).iconPath).toBe(
      '/img/icons/buildings/bld_refinery_lv3.webp',
    )
    // lv5 is not generated: level 6 keeps the lv3 look.
    expect(getBuildingIcon('bld_refinery', 6, available).iconPath).toBe(
      '/img/icons/buildings/bld_refinery_lv3.webp',
    )
    expect(getBuildingIcon('bld_refinery', 10, available).iconPath).toBe(
      '/img/icons/buildings/bld_refinery_lv7.webp',
    )
  })
})

describe('getAsteroidIconPath', () => {
  const available = new Set([
    'asteroids/ast_icy_rare_v1',
    'asteroids/ast_icy_rare_v2',
    'asteroids/ast_icy_rare_v3',
    'asteroids/ast_icy_rare_v4',
  ])

  it('uses the template icon when it has no variants', () => {
    expect(getAsteroidIconPath('ast_icy_rare', 'a-1', none)).toBe(
      '/img/icons/asteroids/ast_icy_rare.webp',
    )
  })

  it('picks one variant per asteroid, the same every time, and uses them all', () => {
    const pathOf = (id: string) => getAsteroidIconPath('ast_icy_rare', id, available)
    expect(pathOf('a-1')).toBe(pathOf('a-1'))
    const picked = new Set(Array.from({ length: 64 }, (_, index) => pathOf(`asteroid-${index}`)))
    expect([...picked].sort()).toEqual([
      '/img/icons/asteroids/ast_icy_rare_v1.webp',
      '/img/icons/asteroids/ast_icy_rare_v2.webp',
      '/img/icons/asteroids/ast_icy_rare_v3.webp',
      '/img/icons/asteroids/ast_icy_rare_v4.webp',
    ])
  })

  it('counts variants up to the first missing one', () => {
    const gap = new Set(['asteroids/ast_icy_rare_v1', 'asteroids/ast_icy_rare_v3'])
    expect(getAsteroidIconPath('ast_icy_rare', 'any', gap)).toBe(
      '/img/icons/asteroids/ast_icy_rare_v1.webp',
    )
  })
})

describe('getStationIconPath', () => {
  const available = new Set(['stations/station_t1_v1', 'stations/station_t2_v1'])

  it('uses a variant of the tier, or of the highest tier below that has one', () => {
    expect(getStationIconPath(2, 's-1', available)).toBe('/img/icons/stations/station_t2_v1.webp')
    expect(getStationIconPath(4, 's-1', available)).toBe('/img/icons/stations/station_t2_v1.webp')
    expect(getStationIconPath(1, 's-1', available)).toBe('/img/icons/stations/station_t1_v1.webp')
  })

  it('falls back to the default station icon without tier images', () => {
    expect(getStationIconPath(3, 's-1', none)).toBe('/img/icons/stations/default_station.webp')
  })
})

describe('getCyclerIconPath', () => {
  it('gives each week one faction, both factions over many weeks', () => {
    expect(cyclerFaction('week-1')).toBe(cyclerFaction('week-1'))
    const factions = new Set(Array.from({ length: 16 }, (_, index) => cyclerFaction(`w-${index}`)))
    expect([...factions].sort()).toEqual(['mars', 'moon'])
  })

  it("draws the faction's ship when it exists, else the Aldrin Cycler", () => {
    const weekId = 'week-1'
    const faction = cyclerFaction(weekId)
    expect(getCyclerIconPath(weekId, new Set([`cyclers/cycler_${faction}`]))).toBe(
      `/img/icons/cyclers/cycler_${faction}.webp`,
    )
    expect(getCyclerIconPath(weekId, none)).toBe('/img/icons/cyclers/aldrin_cycler.webp')
  })
})

describe('buildingIconScale', () => {
  it('draws the base look small and the look of the last levels at nearly full size', () => {
    expect(buildingIconScale(1, 10)).toBe(BUILDING_BASE_SCALE)
    expect(buildingIconScale(5, 10)).toBeGreaterThan(buildingIconScale(3, 10))
    expect(buildingIconScale(9, 10)).toBeGreaterThan(0.9)
    expect(buildingIconScale(10, 10)).toBe(1)
    expect(buildingIconScale(1, 1)).toBe(1)
  })
})

describe('getBuildingIcon', () => {
  it('tells the level the drawn look starts at', () => {
    const available = new Set(['buildings/bld_refinery_lv5'])
    expect(getBuildingIcon('bld_refinery', 6, available).fromLevel).toBe(5)
    expect(getBuildingIcon('bld_refinery', 4, available).fromLevel).toBe(1)
  })
})
