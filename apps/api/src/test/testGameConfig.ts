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
