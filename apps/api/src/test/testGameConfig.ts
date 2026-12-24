import { miningRigCargoForLevel } from '@beltwork/domain'
import {
  objectivesFollowPrerequisites,
  parseGameCatalog,
  REFERENCE_RULES,
  type GameCatalog,
  type RawGameConfig,
} from '@beltwork/game-config'
import { apiGameConfigFromCatalog, loadApiGameConfig, type ApiGameConfig } from '../game-config.js'

/**
 * The repository's game config, unchanged, loaded once per test file with the same loader as the
 * API boot. Tests of the starter station (roadmap item `P2-07`) build their server with it, so a
 * new station gets the startup buildings of `gameconfig/new-station.json`.
 */
export const repositoryGameConfig: ApiGameConfig = await loadApiGameConfig()

/**
 * The reference rules of the test catalogs: every rule but `objectives-follow-prerequisites`. The
 * objectives of the first session (`gameconfig/objectives.json`) start from the pre-built core of
 * `gameconfig/new-station.json`, which the bare station of {@link testGameConfig} lacks.
 */
const TEST_REFERENCE_RULES = REFERENCE_RULES.filter(
  (rule) => rule !== objectivesFollowPrerequisites,
)

/**
 * Parses a test variant of the game config with the rules of the test catalogs. Use it instead of
 * `parseGameCatalog` for a catalog built from {@link testGameCatalog}, whose new station has no
 * startup buildings.
 *
 * @example
 * parseTestGameCatalog({ ...testGameCatalog.config, hubs: { ...hubs, min_commission_rate: 0.05 } })
 *
 * @param raw The config files, usually `testGameCatalog.config` with one value changed.
 * @returns The validated catalog.
 * @throws GameConfigError when the config is invalid.
 */
export function parseTestGameCatalog(raw: RawGameConfig): GameCatalog {
  return parseGameCatalog(raw, { rules: TEST_REFERENCE_RULES })
}

/**
 * The game config of the test servers and services: the repository's config, with one change. A
 * new station starts bare, with no startup buildings, and keeps the starting inventory and
 * credits of `gameconfig/new-station.json`. Each test then places exactly the buildings its
 * feature needs (`test/stationFixtures.ts`), so it does not depend on the pre-built core, and a
 * test that needs a station without a reactor or without storage does not remove buildings first.
 * Tests of the core itself use {@link repositoryGameConfig}.
 *
 * Tests read balancing values from here instead of hard-coding them, so a config change does not
 * need a test change unless behaviour changes. It is parsed by {@link parseTestGameCatalog}.
 */
export const testGameConfig: ApiGameConfig = apiGameConfigFromCatalog(
  parseTestGameCatalog({
    ...repositoryGameConfig.catalog.config,
    newStation: { ...repositoryGameConfig.catalog.config.newStation, startup_buildings: [] },
  }),
)

/** Shorthand for `testGameConfig.catalog`. */
export const testGameCatalog: GameCatalog = testGameConfig.catalog

/**
 * The units a rig of the test config carries home at most.
 *
 * @param docksLevel The level of the mining docks it is launched from.
 * @returns Whole units.
 */
export function testRigCargoUnits(docksLevel = 1): number {
  return miningRigCargoForLevel(docksLevel, testGameConfig.miningDockRig.rigCargoScaling)
}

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
 * The test catalog with the station scan guarantee of `map.json` set by the test (roadmap item
 * `P5-04`).
 *
 * @param minAsteroids Asteroids that are not depleted that each station keeps within its level 1
 *   scan range, or `null` to turn the guarantee off.
 * @returns A new catalog; `testGameCatalog` is not changed.
 */
export function testCatalogWithStationScanGuarantee(minAsteroids: number | null): GameCatalog {
  const map = testGameCatalog.config.map
  return {
    ...testGameCatalog,
    config: {
      ...testGameCatalog.config,
      map: {
        ...map,
        asteroid_spawn_rules: {
          ...map.asteroid_spawn_rules,
          station_scan_guarantee: {
            enabled: minAsteroids !== null,
            min_asteroids: minAsteroids ?? 1,
          },
        },
      },
    },
  }
}

/** Resource fractions of an asteroid template of the test catalog. */
export function testAsteroidComposition(templateId: string): Readonly<Record<string, number>> {
  const template = testGameCatalog.asteroidTemplatesById.get(templateId)
  if (!template) {
    throw new Error(`the test config has no asteroid template ${templateId}`)
  }
  return template.composition
}
