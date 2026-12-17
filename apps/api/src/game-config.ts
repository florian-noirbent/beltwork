import { STATION_SLOT_COUNT } from '@beltwork/contracts'
import {
  scannerRulesFromCatalog,
  stationRulesFromCatalog,
  tradeDockRulesFromCatalog,
  type NetWorthValuation,
  type ScannerRules,
  type StationRules,
  type TradeDockRules,
} from '@beltwork/domain'
import { GAME_CONFIG_FILES, GameConfigError, type GameCatalog } from '@beltwork/game-config'
import { defaultGameConfigDir, loadGameCatalog } from '@beltwork/game-config/loader'
import { netWorthValuationFromCatalog } from './application/leaderboard/station-net-worth.js'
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
  /** The game config that the station simulation reads (`stationRulesFromCatalog`). */
  stationRules: StationRules
  /** The scanner buildings and their range scaling (`scannerRulesFromCatalog`, decision D18). */
  scannerRules: ScannerRules
  /** The Trade Dock: its freighter, freighter slots and commission (`tradeDockRulesFromCatalog`). */
  tradeDock: TradeDockRules
  /**
   * The base values and building costs that a net worth is counted at
   * (`netWorthValuationFromCatalog`, ADR-0012, section 2).
   */
  netWorthValuation: NetWorthValuation
}

/**
 * Checks that every startup building of `new-station.json` stands in one of the station's slots.
 * The slot count is part of the HTTP contract (`STATION_SLOT_COUNT`), so `@beltwork/game-config`
 * checks only that a slot index is a whole number of at least 1.
 *
 * @param catalog Validated game catalog.
 * @throws GameConfigError listing every startup building whose slot is above the slot count.
 */
export function assertStartupBuildingSlots(catalog: GameCatalog): void {
  const issues = catalog.config.newStation.startup_buildings.flatMap((building, index) =>
    building.slot_index > STATION_SLOT_COUNT
      ? [
          {
            file: GAME_CONFIG_FILES.newStation.fileName,
            path: ['startup_buildings', index, 'slot_index'],
            message: `slot ${building.slot_index} is above the ${STATION_SLOT_COUNT} slots of a station`,
          },
        ]
      : [],
  )
  if (issues.length > 0) {
    throw new GameConfigError(issues)
  }
}

/**
 * Builds the game config of the API from a validated catalog: checks that the startup buildings
 * fit the station's slots, reads the settings the API looks up by name and builds the station
 * and scanner rules, so that a config without them fails here instead of on first use.
 *
 * @param catalog Validated game catalog.
 * @returns The catalog, the settings read from it, the station rules and the Trade Dock rules.
 * @throws GameConfigError naming a startup building outside the slots or a missing setting, such
 * as the mining docks rig. A config without a Trade Dock fails its reference checks before.
 */
export function apiGameConfigFromCatalog(catalog: GameCatalog): ApiGameConfig {
  assertStartupBuildingSlots(catalog)
  const miningDockRig = miningDockRigConfig(catalog)
  return {
    catalog,
    miningDockRig,
    stationRules: stationRulesFromCatalog(catalog),
    scannerRules: scannerRulesFromCatalog(catalog),
    tradeDock: tradeDockRulesFromCatalog(catalog),
    netWorthValuation: netWorthValuationFromCatalog(catalog),
  }
}

/**
 * Loads the game config for the API: reads and validates `gameconfig/` with
 * `@beltwork/game-config`, then builds the API's view of it (`apiGameConfigFromCatalog`).
 *
 * Called once per process (API boot, CLI scripts). The result is injected through `AppServices`;
 * no module reads the config files or recomputes these settings on its own.
 *
 * @param dir Directory of the config files. Defaults to the repository's `gameconfig/`.
 * @returns The catalog, the settings read from it and the station rules.
 * @throws GameConfigError listing every issue found, a startup building outside the slots, or
 * naming a missing setting such as the mining docks rig.
 */
export async function loadApiGameConfig(
  dir: string = defaultGameConfigDir(),
): Promise<ApiGameConfig> {
  return apiGameConfigFromCatalog(await loadGameCatalog(dir))
}
