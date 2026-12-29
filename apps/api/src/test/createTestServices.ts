import { createLiveUpdateStreams, createStationPorts } from '../app-services.js'
import { env } from '../config.js'
import { db } from '../db/client.js'
import { allowAllChatModerator } from '../infra/chat-moderator.js'
import { DrizzleIdempotencyKeys } from '../infra/idempotency-keys.js'
import { createAppMetrics } from '../observability/app-metrics.js'
import { buildGameDomainEventHandlerRegistry } from '../services/domain-events/game-domain-event-registry.js'
import type { AppServices } from '../types/api.js'
import { createTestClock } from './testClock.js'
import { testGameConfig } from './testGameConfig.js'
import { createTestLogger } from './testLogger.js'

/**
 * For tests that call services directly, without a server. By default the clock stands at
 * `TEST_CLOCK_START`, the chat moderator allows every message, the Google verifier rejects every
 * token, and the live update streams connect only when a stream opens.
 */
export function createTestServices(overrides: Partial<AppServices> = {}): AppServices {
  const base = { db, logger: createTestLogger(), clock: createTestClock() }
  return {
    ...base,
    testClock: null,
    env,
    ...createStationPorts(overrides.db ?? db, overrides.catalog ?? testGameConfig.catalog),
    idempotencyKeys: new DrizzleIdempotencyKeys(),
    liveUpdateStreams: createLiveUpdateStreams(env, { ...base, ...overrides }),
    chatModerator: allowAllChatModerator,
    payments: null,
    appStores: { apple: null, google: null },
    email: null,
    checkReadiness: () => Promise.resolve(),
    verifyGoogleIdToken: () => Promise.reject(new Error('invalid_google_token')),
    appleSignIn: null,
    metrics: createAppMetrics(),
    ...testGameConfig,
    domainEventHandlers: buildGameDomainEventHandlerRegistry(),
    ...overrides,
  }
}
