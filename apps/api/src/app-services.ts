import { systemClock } from './clock.js'
import { env } from './config.js'
import { db, pool, type Database } from './db/client.js'
import { createDatabaseReadinessCheck } from './db/readiness.js'
import { DrizzleIdempotencyKeys } from './infra/idempotency-keys.js'
import { DrizzleLedger } from './infra/ledger.js'
import { DrizzleStationJournal } from './infra/station-journal.js'
import { DrizzleStationTransactions } from './infra/station-transactions.js'
import { DrizzleStationWakeSchedule } from './infra/station-wake-schedule.js'
import { DrizzleStationRepository } from './infra/station.repository.js'
import { createAppMetrics } from './observability/app-metrics.js'
import { buildGameDomainEventHandlerRegistry } from './services/domain-events/game-domain-event-registry.js'
import { BUILDING_UPGRADE_DURATION_MS } from './services/station.service.js'
import type { AppLogger, AppServices, BuildServerOptions } from './types/api.js'
import { createDefaultVerifyGoogleIdToken } from './utils/google.js'

/**
 * Builds the Drizzle adapters of the station ports that the settle sequence runs on
 * (`application/settle-station.ts`). The repository derives an upgrade's finish from
 * `BUILDING_UPGRADE_DURATION_MS`.
 *
 * @param database Client whose transactions the settle opens.
 * @returns The four station ports of `AppServices`.
 */
export function createStationPorts(
  database: Database,
): Pick<
  AppServices,
  'stationTransactions' | 'stationRepository' | 'stationJournal' | 'stationWakeSchedule'
> {
  return {
    stationTransactions: new DrizzleStationTransactions(database),
    stationRepository: new DrizzleStationRepository({
      upgradeDurationMs: BUILDING_UPGRADE_DURATION_MS,
    }),
    stationJournal: new DrizzleStationJournal(),
    stationWakeSchedule: new DrizzleStationWakeSchedule(),
  }
}

/**
 * Builds the service container shared by routes and the domain event agent. The API process
 * builds it in `buildServerWithServices`, and the worker process (`worker.ts`) builds its own.
 *
 * Each call creates the metrics of its process (`createAppMetrics`), with a gauge of the shared
 * pool's connections; a collector that fails is logged as `metrics_collector_failed`. The default
 * readiness check is `createDatabaseReadinessCheck` on the shared pool.
 *
 * @param options The game config, and optional dependency overrides used by tests.
 * @param logger Logger for services: the Fastify logger in the API, a pino logger in the worker.
 * @returns Service container.
 */
export function createAppServices(options: BuildServerOptions, logger: AppLogger): AppServices {
  return {
    db,
    logger,
    clock: options.clock ?? systemClock,
    env,
    ...createStationPorts(db),
    ledger: new DrizzleLedger(),
    idempotencyKeys: new DrizzleIdempotencyKeys(),
    checkReadiness: options.checkReadiness ?? createDatabaseReadinessCheck(pool),
    metrics: createAppMetrics({
      pool,
      onCollectorError: (collector, error) =>
        logger.error({ err: error, collector }, 'metrics_collector_failed'),
    }),
    verifyGoogleIdToken: options.verifyGoogleIdToken ?? createDefaultVerifyGoogleIdToken(env),
    catalog: options.catalog,
    miningDockRig: options.miningDockRig,
    stationRules: options.stationRules,
    domainEventHandlers: buildGameDomainEventHandlerRegistry(),
  }
}
