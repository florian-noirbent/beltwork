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

/** The catalog and the settings the API looks up by name. */
export type ApiGameConfig = {
  catalog: GameCatalog
  miningDockRig: MiningDockRigConfig
  stationRules: StationRules
  scannerRules: ScannerRules
  tradeDock: TradeDockRules
  netWorthValuation: NetWorthValuation
}

/**
 * The slot count is part of the HTTP contract (`STATION_SLOT_COUNT`), so `@beltwork/game-config`
 * cannot check it.
 */
function assertStartupBuildingSlots(catalog: GameCatalog): void {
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

/** A catalog that lacks a setting the API needs fails here instead of on first use. */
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

/** Called once per process. The result is injected through `AppServices`. */
export async function loadApiGameConfig(
  dir: string = defaultGameConfigDir(),
): Promise<ApiGameConfig> {
  return apiGameConfigFromCatalog(await loadGameCatalog(dir))
}
