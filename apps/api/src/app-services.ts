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
import type { AppLogger, AppServices, BuildServerOptions } from './types/api.js'
import { createDefaultVerifyGoogleIdToken } from './utils/google.js'

/**
 * Builds the Drizzle adapters of the station ports that the settle sequence runs on
 * (`application/settle-station.ts`), and the ledger, which the station repository posts the
 * transit releases through.
 *
 * @param database Client whose transactions the settle opens.
 * @returns The four station ports and the ledger of `AppServices`.
 */
export function createStationPorts(
  database: Database,
): Pick<
  AppServices,
  'stationTransactions' | 'stationRepository' | 'stationJournal' | 'stationWakeSchedule' | 'ledger'
> {
  const ledger = new DrizzleLedger()
  return {
    stationTransactions: new DrizzleStationTransactions(database),
    stationRepository: new DrizzleStationRepository(ledger),
    stationJournal: new DrizzleStationJournal(),
    stationWakeSchedule: new DrizzleStationWakeSchedule(),
    ledger,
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
    scannerRules: options.scannerRules,
    tradeDock: options.tradeDock,
    domainEventHandlers: buildGameDomainEventHandlerRegistry(),
  }
}
