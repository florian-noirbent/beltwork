import { env } from '../config.js'
import { db } from '../db/client.js'
import { DrizzleLedger } from '../infra/ledger.js'
import { DrizzleStationRepository } from '../infra/station.repository.js'
import { createAppMetrics } from '../observability/app-metrics.js'
import { buildGameDomainEventHandlerRegistry } from '../services/domain-events/game-domain-event-registry.js'
import { BUILDING_UPGRADE_DURATION_MS } from '../services/station.service.js'
import type { AppServices } from '../types/api.js'
import { createTestClock } from './testClock.js'
import { testGameConfig } from './testGameConfig.js'
import { createTestLogger } from './testLogger.js'

/**
 * Builds a complete `AppServices` for tests that call services directly, without a server.
 *
 * Defaults: the shared test database client, the parsed env, a mock logger
 * (`createTestLogger`), a test clock standing at `TEST_CLOCK_START` (`createTestClock`), the Drizzle
 * station repository with the API's upgrade duration, the Drizzle ledger, a
 * readiness check that passes, a Google verifier that rejects every token, fresh metrics without a
 * pool gauge, the repository's game config, and the game domain event registry.
 *
 * @param overrides Services to replace, such as a fake `db` or a logger to assert on.
 * @returns Service container typed as `AppServices`, without casts at the call site.
 */
export function createTestServices(overrides: Partial<AppServices> = {}): AppServices {
  return {
    db,
    logger: createTestLogger(),
    clock: createTestClock(),
    env,
    stationRepository: new DrizzleStationRepository({
      upgradeDurationMs: BUILDING_UPGRADE_DURATION_MS,
    }),
    ledger: new DrizzleLedger(),
    checkReadiness: () => Promise.resolve(),
    verifyGoogleIdToken: () => Promise.reject(new Error('invalid_google_token')),
    metrics: createAppMetrics(),
    ...testGameConfig,
    domainEventHandlers: buildGameDomainEventHandlerRegistry(),
    ...overrides,
  }
}
