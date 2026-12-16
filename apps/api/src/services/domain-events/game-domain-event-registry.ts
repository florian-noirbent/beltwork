import { STATION_WAKE_EVENT_TYPE } from '../../application/ports/station-wake-schedule.js'
import type { AppServices } from '../../types/api.js'
import { STATION_BUILDING_UPGRADE_FINALIZE_EVENT_TYPE } from '../station.service.js'
import {
  STATION_MINING_COMPLETED_EVENT_TYPE,
  STATION_MINING_RIG_ARRIVED_EVENT_TYPE,
  STATION_MINING_RIG_RETURNED_EVENT_TYPE,
} from '../mining.service.js'
import { IDEMPOTENCY_KEYS_CLEANUP_EVENT_TYPE } from '../idempotency-keys-cleanup.service.js'
import { CONTRACT_WEEK_OPEN_EVENT_TYPE } from '../contract.service.js'
import {
  registerStationDomainEventHandler,
  registerWorldDomainEventHandler,
  type DomainEventHandlerRegistry,
} from './types.js'
import { contractWeekOpenEventHandler } from './handlers/contract-week-open.handler.js'
import { idempotencyKeysCleanupEventHandler } from './handlers/idempotency-keys-cleanup.handler.js'
import { stationBuildingUpgradeFinalizeEventHandler } from './handlers/station-building-upgrade-finalize.handler.js'
import { stationMiningPhaseEndEventHandler } from './handlers/station-mining-phase-end.handler.js'
import { stationWakeEventHandler } from './handlers/station-wake.handler.js'

/**
 * The handlers of the game's event types. The station-scoped ones settle the station at the
 * event's `due_at` (ADR-0003, section 1): `station.wake.v1` does nothing more, and the old upgrade
 * event and the three old mining events, which nothing schedules any more, then delete their row.
 * The two world-scoped handlers take no station lock: `world.idempotency_keys.cleanup.v1` deletes
 * old idempotency keys, and `contracts.week.open.v1` ensures the current contract week.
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
      stationMiningPhaseEndEventHandler,
    ),
    [STATION_MINING_COMPLETED_EVENT_TYPE]: registerStationDomainEventHandler(
      stationMiningPhaseEndEventHandler,
    ),
    [STATION_MINING_RIG_RETURNED_EVENT_TYPE]: registerStationDomainEventHandler(
      stationMiningPhaseEndEventHandler,
    ),
    [IDEMPOTENCY_KEYS_CLEANUP_EVENT_TYPE]: registerWorldDomainEventHandler(
      idempotencyKeysCleanupEventHandler,
    ),
    [CONTRACT_WEEK_OPEN_EVENT_TYPE]: registerWorldDomainEventHandler(contractWeekOpenEventHandler),
  }
}
