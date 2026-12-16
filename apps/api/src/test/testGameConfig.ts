import { parseGameCatalog, type GameCatalog } from '@beltwork/game-config'
import { apiGameConfigFromCatalog, loadApiGameConfig, type ApiGameConfig } from '../game-config.js'

/**
 * The repository's game config, unchanged, loaded once per test file with the same loader as the
 * API boot. Tests of the starter station (roadmap item `P2-07`) build their server with it, so a
 * new station gets the startup buildings of `gameconfig/new-station.json`.
 */
export const repositoryGameConfig: ApiGameConfig = await loadApiGameConfig()

/**
 * The game config of the test servers and services: the repository's config, with one change. A
 * new station starts bare, with no startup buildings, and keeps the starting inventory and
 * credits of `gameconfig/new-station.json`. Each test then places exactly the buildings its
 * feature needs (`test/stationFixtures.ts`), so it does not depend on the pre-built core, and a
 * test that needs a station without a reactor or without storage does not remove buildings first.
 * Tests of the core itself use {@link repositoryGameConfig}.
 *
 * Tests read balancing values from here instead of hard-coding them, so a config change does not
 * need a test change unless behaviour changes.
 */
export const testGameConfig: ApiGameConfig = apiGameConfigFromCatalog(
  parseGameCatalog({
    ...repositoryGameConfig.catalog.config,
    newStation: { ...repositoryGameConfig.catalog.config.newStation, startup_buildings: [] },
  }),
)

/** Shorthand for `testGameConfig.catalog`. */
export const testGameCatalog: GameCatalog = testGameConfig.catalog

/** A building of the test catalog, as `buildings.json` defines it. */
type TestBuildingDefinition = GameCatalog['config']['buildings']['buildings'][number]

/**
 * The test catalog with one building's definition changed, for tests of a rule that a config
 * value turns on or off.
 *
 * @example
 * testCatalogWithBuilding('life_support', { enabled: false })
 *
 * @param buildingType Building id in `buildings.json`.
 * @param change The fields to replace.
 * @returns A new catalog; `testGameCatalog` is not changed.
 */
export function testCatalogWithBuilding(
  buildingType: string,
  change: Partial<TestBuildingDefinition>,
): GameCatalog {
  const buildings = testGameCatalog.config.buildings.buildings.map((building) =>
    building.id === buildingType ? { ...building, ...change } : building,
  )
  return {
    ...testGameCatalog,
    config: {
      ...testGameCatalog.config,
      buildings: { ...testGameCatalog.config.buildings, buildings },
    },
    buildingsById: new Map(buildings.map((building) => [building.id, building])),
  }
}

/**
 * The test catalog with the station scan guarantee of `map.json` turned on (roadmap item `P5-04`).
 *
 * @param minAsteroids Asteroids that are not depleted that each station keeps within its level 1
 *   scan range.
 * @returns A new catalog; `testGameCatalog` is not changed.
 */
export function testCatalogWithStationScanGuarantee(minAsteroids: number): GameCatalog {
  const map = testGameCatalog.config.map
  return {
    ...testGameCatalog,
    config: {
      ...testGameCatalog.config,
      map: {
        ...map,
        asteroid_spawn_rules: {
          ...map.asteroid_spawn_rules,
          station_scan_guarantee: { enabled: true, min_asteroids: minAsteroids },
        },
      },
    },
  }
}
