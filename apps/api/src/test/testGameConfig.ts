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
