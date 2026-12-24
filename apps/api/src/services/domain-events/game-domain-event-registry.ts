import { STATION_WAKE_EVENT_TYPE } from '../../application/ports/station-wake-schedule.js'
import type { AppServices } from '../../types/api.js'
import { STATION_BUILDING_UPGRADE_FINALIZE_EVENT_TYPE } from '../station.service.js'
import {
  STATION_MINING_COMPLETED_EVENT_TYPE,
  STATION_MINING_RIG_ARRIVED_EVENT_TYPE,
  STATION_MINING_RIG_RETURNED_EVENT_TYPE,
} from '../mining.service.js'
import { ASTEROID_BELT_TOP_UP_EVENT_TYPE } from '../asteroid-belt.service.js'
import { CHAT_CLEANUP_EVENT_TYPE } from '../chat-cleanup.service.js'
import { IDEMPOTENCY_KEYS_CLEANUP_EVENT_TYPE } from '../idempotency-keys-cleanup.service.js'
import { GUEST_CLEANUP_EVENT_TYPE } from '../guest-cleanup.service.js'
import { OLD_ROWS_CLEANUP_EVENT_TYPE } from '../old-rows-cleanup.service.js'
import { CONTRACT_WEEK_OPEN_EVENT_TYPE } from '../contract.service.js'
import {
  registerStationDomainEventHandler,
  registerWorldDomainEventHandler,
  type DomainEventHandlerRegistry,
} from './types.js'
import { asteroidBeltTopUpEventHandler } from './handlers/asteroid-belt-top-up.handler.js'
import { chatCleanupEventHandler } from './handlers/chat-cleanup.handler.js'
import { contractWeekOpenEventHandler } from './handlers/contract-week-open.handler.js'
import { guestCleanupEventHandler } from './handlers/guest-cleanup.handler.js'
import { idempotencyKeysCleanupEventHandler } from './handlers/idempotency-keys-cleanup.handler.js'
import { oldRowsCleanupEventHandler } from './handlers/old-rows-cleanup.handler.js'
import { stationBuildingUpgradeFinalizeEventHandler } from './handlers/station-building-upgrade-finalize.handler.js'
import { stationMiningPhaseEndEventHandler } from './handlers/station-mining-phase-end.handler.js'
import { stationWakeEventHandler } from './handlers/station-wake.handler.js'

/**
 * The handlers of the game's event types. The station-scoped ones settle the station at the
 * event's `due_at` (ADR-0003, section 1): `station.wake.v1` does nothing more, and the old upgrade
 * event and the three old mining events, which nothing schedules any more, then delete their row.
 * The world-scoped handlers take no station lock in their own transaction:
 * `world.idempotency_keys.cleanup.v1` deletes old idempotency keys, `world.guests.cleanup.v1`
 * deletes abandoned guests (each in a transaction of its own, under the guest's station lock),
 * `world.chat_messages.cleanup.v1` deletes old chat messages, `world.old_rows.cleanup.v1`
 * deletes ended sessions, old journal entries and old depleted asteroids,
 * `world.asteroid_belt.top_up.v1` tops the asteroid belt up, and `contracts.week.open.v1` ensures
 * the current contract week.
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
    [GUEST_CLEANUP_EVENT_TYPE]: registerWorldDomainEventHandler(guestCleanupEventHandler),
    [CHAT_CLEANUP_EVENT_TYPE]: registerWorldDomainEventHandler(chatCleanupEventHandler),
    [OLD_ROWS_CLEANUP_EVENT_TYPE]: registerWorldDomainEventHandler(oldRowsCleanupEventHandler),
    [ASTEROID_BELT_TOP_UP_EVENT_TYPE]: registerWorldDomainEventHandler(
      asteroidBeltTopUpEventHandler,
    ),
    [CONTRACT_WEEK_OPEN_EVENT_TYPE]: registerWorldDomainEventHandler(contractWeekOpenEventHandler),
  }
}
