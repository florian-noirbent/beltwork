import { miningRigCargoForLevel } from '@beltwork/domain'
import {
  objectivesFollowPrerequisites,
  parseGameCatalog,
  REFERENCE_RULES,
  type GameCatalog,
  type RawGameConfig,
} from '@beltwork/game-config'
import { apiGameConfigFromCatalog, loadApiGameConfig, type ApiGameConfig } from '../game-config.js'

/** Unchanged, for tests of the starter station: a new station gets the startup buildings. */
export const repositoryGameConfig: ApiGameConfig = await loadApiGameConfig()

/**
 * Every rule but `objectives-follow-prerequisites`: the objectives start from the pre-built core,
 * which the bare station of {@link testGameConfig} lacks.
 */
const TEST_REFERENCE_RULES = REFERENCE_RULES.filter(
  (rule) => rule !== objectivesFollowPrerequisites,
)

/** For a catalog built from {@link testGameCatalog}, whose new station has no startup buildings. */
export function parseTestGameCatalog(raw: RawGameConfig): GameCatalog {
  return parseGameCatalog(raw, { rules: TEST_REFERENCE_RULES })
}

/**
 * The repository's config, with two changes. A new station starts bare, with no startup buildings,
 * so each test places exactly the buildings its feature needs (`test/stationFixtures.ts`). It starts
 * with credits, which the repository's does not, so a test can buy at a hub at once.
 *
 * Tests read balancing values from here instead of hard-coding them.
 */
export const testGameConfig: ApiGameConfig = apiGameConfigFromCatalog(
  parseTestGameCatalog({
    ...repositoryGameConfig.catalog.config,
    newStation: {
      ...repositoryGameConfig.catalog.config.newStation,
      startup_buildings: [],
      starting_credits: 10_000,
    },
  }),
)

export const testGameCatalog: GameCatalog = testGameConfig.catalog

/** The most a rig carries home. */
export function testRigCargoUnits(docksLevel = 1): number {
  return miningRigCargoForLevel(docksLevel, testGameConfig.miningDockRig.rigCargoScaling)
}

type TestBuildingDefinition = GameCatalog['config']['buildings']['buildings'][number]

/** For tests of a rule that a config value turns on or off. */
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

export function testCatalogWithStationScanGuarantee(
  minAsteroids: number | null,
  minAsteroidsAtCreation = minAsteroids,
): GameCatalog {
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
            min_asteroids_at_creation: minAsteroidsAtCreation ?? 1,
          },
        },
      },
    },
  }
}

export function testAsteroidComposition(templateId: string): Readonly<Record<string, number>> {
  const template = testGameCatalog.asteroidTemplatesById.get(templateId)
  if (!template) {
    throw new Error(`the test config has no asteroid template ${templateId}`)
  }
  return template.composition
}
