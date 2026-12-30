import { describe, expect, it } from 'vitest'
import { testCatalogWithStationScanGuarantee, testGameCatalog } from '../test/testGameConfig.js'
import { mapRules, spawnDistances } from './config.js'

describe('mapRules', () => {
  const map = testGameCatalog.config.map

  it('reads the hub distance from map.json and the hub positions from hubs.json', () => {
    const rules = mapRules(testGameCatalog)

    expect(rules.spawnConstraints.minHubDistance).toBe(map.spawn_constraints.min_hub_distance)
    expect(rules.hubPoints).toEqual(
      testGameCatalog.config.hubs.hubs.map((hub) => ({ x: hub.x, y: hub.y })),
    )
  })

  it('reads the belt rules, with no guarantee while it is off', () => {
    expect(mapRules(testCatalogWithStationScanGuarantee(null)).asteroidSpawnRules).toEqual({
      targetNonDepletedAsteroids: map.asteroid_spawn_rules.target_non_depleted_asteroids,
      seed: map.asteroid_spawn_rules.seed,
      topUpIntervalMs: map.asteroid_spawn_rules.top_up_interval_sec * 1000,
      driftSpeed: map.asteroid_spawn_rules.drift_speed_units_per_hour,
      stationScanGuarantee: null,
    })
  })

  it('reads the station spawn rules', () => {
    expect(mapRules(testGameCatalog).stationSpawnRules).toEqual({
      avoidOverlapRadius: map.station_spawn_rules.avoid_overlap_radius,
      minBorderDistance: map.station_spawn_rules.min_border_distance,
    })
  })

  it('reads the time after which a station is hidden, in milliseconds', () => {
    expect(map.inactive_stations.hide_after_days).toBe(30)
    expect(mapRules(testGameCatalog).hideStationAfterMs).toBe(30 * 24 * 60 * 60 * 1000)
  })

  it('has the guarantee on in map.json, with five asteroids at creation and one afterwards', () => {
    expect(mapRules(testGameCatalog).asteroidSpawnRules.stationScanGuarantee).toMatchObject({
      minAsteroids: 1,
      minAsteroidsAtCreation: 5,
    })
  })

  it('gives an enabled guarantee the level 1 range of the scanner', () => {
    const scanner = testGameCatalog.config.buildings.buildings.find(
      (building) => building.id === 'scanner_survey',
    )
    const levelOneRange = scanner?.level_scaling.find(
      (entry) => entry.stat === testGameCatalog.config.asteroids.scan_rules.scan_range_stat,
    )?.base

    expect(
      mapRules(testCatalogWithStationScanGuarantee(2)).asteroidSpawnRules.stationScanGuarantee,
    ).toEqual({ rangeUnits: levelOneRange, minAsteroids: 2, minAsteroidsAtCreation: 2 })
  })

  it('gives the domain spawn rules every distance of map.json', () => {
    expect(spawnDistances(mapRules(testGameCatalog))).toEqual({
      minHubDistance: map.spawn_constraints.min_hub_distance,
      stationOverlapRadius: map.station_spawn_rules.avoid_overlap_radius,
      minStationToAsteroidDistance: map.spawn_constraints.min_station_to_asteroid_distance,
      minAsteroidSeparation: map.spawn_constraints.min_asteroid_separation,
    })
  })
})
