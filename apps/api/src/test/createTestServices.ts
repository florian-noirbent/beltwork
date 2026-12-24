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
 * Builds a complete `AppServices` for tests that call services directly, without a server.
 *
 * Defaults: the shared test database client, the parsed env, a mock logger
 * (`createTestLogger`), a test clock standing at `TEST_CLOCK_START` (`createTestClock`), the Drizzle
 * station ports and ledger of `createStationPorts` on the `db` override when one is given and on
 * the shared client otherwise, the Drizzle idempotency keys, live update streams on the test
 * database that connect only when a stream opens, a chat moderator that allows every message, a readiness check that passes, a Google verifier that rejects every token, fresh metrics without a
 * pool gauge, the repository's game config, and the game domain event registry.
 *
 * @param overrides Services to replace, such as a fake `db` or a logger to assert on.
 * @returns Service container typed as `AppServices`, without casts at the call site.
 */
export function createTestServices(overrides: Partial<AppServices> = {}): AppServices {
  const base = { db, logger: createTestLogger(), clock: createTestClock() }
  return {
    ...base,
    testClock: null,
    env,
    ...createStationPorts(overrides.db ?? db),
    idempotencyKeys: new DrizzleIdempotencyKeys(),
    liveUpdateStreams: createLiveUpdateStreams(env, { ...base, ...overrides }),
    chatModerator: allowAllChatModerator,
    checkReadiness: () => Promise.resolve(),
    verifyGoogleIdToken: () => Promise.reject(new Error('invalid_google_token')),
    metrics: createAppMetrics(),
    ...testGameConfig,
    domainEventHandlers: buildGameDomainEventHandlerRegistry(),
    ...overrides,
  }
}
