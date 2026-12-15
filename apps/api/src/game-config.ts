import { stationRulesFromCatalog, type StationRules } from '@beltwork/domain'
import type { GameCatalog } from '@beltwork/game-config'
import { defaultGameConfigDir, loadGameCatalog } from '@beltwork/game-config/loader'
import { miningDockRigConfig, type MiningDockRigConfig } from './services/mining-config.service.js'

/**
 * The game config as the API uses it: the catalog, and the settings the API looks up by name,
 * read from it once.
 */
export type ApiGameConfig = {
  /** Validated, immutable catalog. */
  catalog: GameCatalog
  /** Rig speeds, cargo and slot scaling of the mining docks. */
  miningDockRig: MiningDockRigConfig
  /**
   * The game config that the station simulation reads (`stationRulesFromCatalog`), with the rig of
   * `miningDockRig`.
   */
  stationRules: StationRules
}

/**
 * Loads the game config for the API: reads and validates `gameconfig/` with
 * `@beltwork/game-config`, then reads the settings the API looks up by name and builds the
 * station rules, so that a config without them fails here instead of on first use.
 *
 * Called once per process (API boot, CLI scripts). The result is injected through `AppServices`;
 * no module reads the config files or recomputes these settings on its own.
 *
 * @param dir Directory of the config files. Defaults to the repository's `gameconfig/`.
 * @returns The catalog, the settings read from it and the station rules.
 * @throws GameConfigError listing every issue found, or naming a missing setting such as the
 * mining docks rig.
 */
export async function loadApiGameConfig(
  dir: string = defaultGameConfigDir(),
): Promise<ApiGameConfig> {
  const catalog = await loadGameCatalog(dir)
  const miningDockRig = miningDockRigConfig(catalog)
  return {
    catalog,
    miningDockRig,
    stationRules: stationRulesFromCatalog(catalog, miningDockRig),
  }
}
