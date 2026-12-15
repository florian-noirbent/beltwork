import { describe, expect, it } from 'vitest'
import { testGameCatalog } from '../test/testGameConfig.js'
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

  it('gives the domain spawn rules every distance of map.json', () => {
    expect(spawnDistances(mapRules(testGameCatalog))).toEqual({
      minHubDistance: map.spawn_constraints.min_hub_distance,
      stationOverlapRadius: map.station_spawn_rules.avoid_overlap_radius,
      minStationToAsteroidDistance: map.spawn_constraints.min_station_to_asteroid_distance,
      minAsteroidSeparation: map.spawn_constraints.min_asteroid_separation,
    })
  })
})
