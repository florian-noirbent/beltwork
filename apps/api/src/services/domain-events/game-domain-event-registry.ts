import { STATION_WAKE_EVENT_TYPE } from '../../application/ports/station-wake-schedule.js'
import type { AppServices } from '../../types/api.js'
import { ANALYTICS_CAPTURE_EVENT_TYPE } from '../analytics.service.js'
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
import { analyticsCaptureEventHandler } from './handlers/analytics-capture.handler.js'
import { asteroidBeltTopUpEventHandler } from './handlers/asteroid-belt-top-up.handler.js'
import { chatCleanupEventHandler } from './handlers/chat-cleanup.handler.js'
import { contractWeekOpenEventHandler } from './handlers/contract-week-open.handler.js'
import { guestCleanupEventHandler } from './handlers/guest-cleanup.handler.js'
import { idempotencyKeysCleanupEventHandler } from './handlers/idempotency-keys-cleanup.handler.js'
import { oldRowsCleanupEventHandler } from './handlers/old-rows-cleanup.handler.js'
import { stationWakeEventHandler } from './handlers/station-wake.handler.js'

/**
 * The station-scoped events settle the station at their `due_at`. The world-scoped ones take no
 * station lock in their own transaction.
 */
export function buildGameDomainEventHandlerRegistry(): DomainEventHandlerRegistry<AppServices> {
  return {
    [STATION_WAKE_EVENT_TYPE]: registerStationDomainEventHandler(stationWakeEventHandler),
    [IDEMPOTENCY_KEYS_CLEANUP_EVENT_TYPE]: registerWorldDomainEventHandler(
      idempotencyKeysCleanupEventHandler,
    ),
    [GUEST_CLEANUP_EVENT_TYPE]: registerWorldDomainEventHandler(guestCleanupEventHandler),
    [CHAT_CLEANUP_EVENT_TYPE]: registerWorldDomainEventHandler(chatCleanupEventHandler),
    [OLD_ROWS_CLEANUP_EVENT_TYPE]: registerWorldDomainEventHandler(oldRowsCleanupEventHandler),
    [ANALYTICS_CAPTURE_EVENT_TYPE]: registerWorldDomainEventHandler(analyticsCaptureEventHandler),
    [ASTEROID_BELT_TOP_UP_EVENT_TYPE]: registerWorldDomainEventHandler(
      asteroidBeltTopUpEventHandler,
    ),
    [CONTRACT_WEEK_OPEN_EVENT_TYPE]: registerWorldDomainEventHandler(contractWeekOpenEventHandler),
  }
}
