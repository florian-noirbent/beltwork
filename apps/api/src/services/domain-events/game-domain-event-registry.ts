import { STATION_WAKE_EVENT_TYPE } from '../../application/ports/station-wake-schedule.js'
import type { AppServices } from '../../types/api.js'
import { STATION_BUILDING_UPGRADE_FINALIZE_EVENT_TYPE } from '../station.service.js'
import {
  STATION_MINING_COMPLETED_EVENT_TYPE,
  STATION_MINING_RIG_ARRIVED_EVENT_TYPE,
  STATION_MINING_RIG_RETURNED_EVENT_TYPE,
} from '../mining.service.js'
import { settleBeforeHandling } from './settle-before-handling.js'
import { registerStationDomainEventHandler, type DomainEventHandlerRegistry } from './types.js'
import { stationBuildingUpgradeFinalizeEventHandler } from './handlers/station-building-upgrade-finalize.handler.js'
import { stationMiningRigArrivedEventHandler } from './handlers/station-mining-rig-arrived.handler.js'
import { stationMiningCompletedEventHandler } from './handlers/station-mining-completed.handler.js'
import { stationMiningRigReturnedEventHandler } from './handlers/station-mining-rig-returned.handler.js'
import { stationWakeEventHandler } from './handlers/station-wake.handler.js'

/**
 * The handlers of the game's event types, all station-scoped. Each one settles the station at the
 * event's `due_at` before anything else (ADR-0003, section 1): `station.wake.v1` does nothing
 * more, the old upgrade event then deletes its row, and the mining handlers then run their own
 * phase change (`settleBeforeHandling`).
 *
 * @returns The registry.
 */
export function buildGameDomainEventHandlerRegistry(): DomainEventHandlerRegistry<AppServices> {
  return {
    [STATION_WAKE_EVENT_TYPE]: registerStationDomainEventHandler(stationWakeEventHandler),
    [STATION_BUILDING_UPGRADE_FINALIZE_EVENT_TYPE]: registerStationDomainEventHandler(
      stationBuildingUpgradeFinalizeEventHandler,
    ),
    [STATION_MINING_RIG_ARRIVED_EVENT_TYPE]: registerStationDomainEventHandler(
      settleBeforeHandling(stationMiningRigArrivedEventHandler),
    ),
    [STATION_MINING_COMPLETED_EVENT_TYPE]: registerStationDomainEventHandler(
      settleBeforeHandling(stationMiningCompletedEventHandler),
    ),
    [STATION_MINING_RIG_RETURNED_EVENT_TYPE]: registerStationDomainEventHandler(
      settleBeforeHandling(stationMiningRigReturnedEventHandler),
    ),
  }
}
