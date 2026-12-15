import type { GameCatalog } from '@beltwork/game-config'
import { loadApiGameConfig, type ApiGameConfig } from '../game-config.js'

/**
 * The repository's game config, loaded once per test file with the same loader as the API boot.
 *
 * Tests read balancing values from here instead of hard-coding them, so a config change does not
 * need a test change unless behaviour changes.
 */
export const testGameConfig: ApiGameConfig = await loadApiGameConfig()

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
