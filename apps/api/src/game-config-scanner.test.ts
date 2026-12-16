import { scanRangeUnits } from '@beltwork/domain'
import { beforeAll, describe, expect, it } from 'vitest'
import { loadApiGameConfig, type ApiGameConfig } from './game-config.js'

/**
 * The scanner rules of `@beltwork/domain` (decision D18, roadmap item `P5-03`) applied to the
 * repository's `gameconfig/`. The domain tests use fixed values; these read the real files, so a
 * config change that leaves a new station unable to scan fails here.
 */
describe('scanner rules on the repository config', () => {
  let config: ApiGameConfig

  beforeAll(async () => {
    config = await loadApiGameConfig()
  })

  it('makes the Scanner and Survey the scanner, with a range that grows at every level', () => {
    const scanner = config.catalog.buildingsById.get('scanner_survey')
    expect([...config.scannerRules.rangeScaling.keys()]).toEqual(['scanner_survey'])
    const ranges = Array.from({ length: scanner?.max_level ?? 0 }, (_, index) =>
      scanRangeUnits([{ buildingType: 'scanner_survey', level: index + 1 }], config.scannerRules),
    )
    expect(ranges[0]).toBeGreaterThan(0)
    for (let index = 1; index < ranges.length; index += 1) {
      expect(ranges[index]).toBeGreaterThan(ranges[index - 1] ?? Infinity)
    }
  })

  it('gives a new station a built scanner, so it can scan and launch in its first session', () => {
    const startup = config.catalog.config.newStation.startup_buildings.map((building) => ({
      buildingType: building.building_id,
      level: building.level,
    }))
    expect(scanRangeUnits(startup, config.scannerRules)).toBeGreaterThan(
      config.catalog.config.map.spawn_constraints.min_station_to_asteroid_distance,
    )
  })
})
