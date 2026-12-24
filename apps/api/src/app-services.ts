import { createOffsetClock, systemClock, type Clock, type OffsetClock } from './clock.js'
import { env } from './config.js'
import { databaseUrl, db, pool, type Database } from './db/client.js'
import { createDatabaseReadinessCheck } from './db/readiness.js'
import type { Env } from './env-schema.js'
import { LiveUpdateStreams } from './http/live-update-streams.js'
import { createChatModerator } from './infra/chat-moderator.js'
import { DrizzleIdempotencyKeys } from './infra/idempotency-keys.js'
import { PgLiveUpdateListener, pgNotificationConnection } from './infra/live-update-listener.js'
import { DrizzleLedger } from './infra/ledger.js'
import { DrizzleStationJournal } from './infra/station-journal.js'
import { DrizzleStationNetWorths } from './infra/station-net-worths.js'
import { DrizzleStationTransactions } from './infra/station-transactions.js'
import { DrizzleStationWakeSchedule } from './infra/station-wake-schedule.js'
import { DrizzleStationRepository } from './infra/station.repository.js'
import { createAppMetrics } from './observability/app-metrics.js'
import { buildGameDomainEventHandlerRegistry } from './services/domain-events/game-domain-event-registry.js'
import { findActiveSessionIds } from './services/session.service.js'
import type { AppLogger, AppServices, BuildServerOptions } from './types/api.js'
import { createDefaultVerifyGoogleIdToken } from './utils/google.js'

/**
 * Builds the Drizzle adapters of the station ports that the settle sequence runs on
 * (`application/settle-station.ts`), and the ledger, which the station repository posts the
 * transit releases through, and the store of the stations' net worth, which the settle writes.
 *
 * @param database Client whose transactions the settle opens.
 * @returns The four station ports, the ledger and the net worth store of `AppServices`.
 */
export function createStationPorts(
  database: Database,
): Pick<
  AppServices,
  | 'stationTransactions'
  | 'stationRepository'
  | 'stationJournal'
  | 'stationWakeSchedule'
  | 'ledger'
  | 'stationNetWorths'
> {
  const ledger = new DrizzleLedger()
  return {
    stationTransactions: new DrizzleStationTransactions(database),
    stationRepository: new DrizzleStationRepository(ledger),
    stationJournal: new DrizzleStationJournal(),
    stationWakeSchedule: new DrizzleStationWakeSchedule(),
    ledger,
    stationNetWorths: new DrizzleStationNetWorths(),
  }
}

/**
 * Builds the live update streams of the process (ADR-0014) with their limits from the environment
 * and a `PgLiveUpdateListener` on a connection of its own to the process's database. Nothing
 * connects until the first stream opens, so a process that serves no stream (the worker, most
 * tests) never opens that connection.
 *
 * @param env Parsed environment, for the `STREAM_*` settings.
 * @param services The logger, and the database and the clock that check the sessions.
 * @param connectionString Database to listen on. Defaults to the database of the process.
 * @returns The streams.
 */
export function createLiveUpdateStreams(
  env: Pick<Env, 'STREAM_MAX_PER_PLAYER' | 'STREAM_MAX_TOTAL' | 'STREAM_HEARTBEAT_MS'>,
  services: Pick<AppServices, 'db' | 'clock' | 'logger'>,
  connectionString: string = databaseUrl,
): LiveUpdateStreams {
  return new LiveUpdateStreams(
    {
      maxPerPlayer: env.STREAM_MAX_PER_PLAYER,
      maxTotal: env.STREAM_MAX_TOTAL,
      heartbeatMs: env.STREAM_HEARTBEAT_MS,
    },
    (handlers) =>
      new PgLiveUpdateListener({
        ...handlers,
        createConnection: pgNotificationConnection(connectionString),
        logger: services.logger,
      }),
    (sessionIds) => findActiveSessionIds(services, sessionIds),
    services.logger,
  )
}

/**
 * Picks the clock of the process. With `TEST_CLOCK_ENABLED` on, it is an `OffsetClock` over the
 * base clock, returned twice: as the clock every service reads and as the handle of
 * `POST /v1/test/clock/advance` (roadmap item `P8-04`). Otherwise it is the base clock, and there
 * is no handle.
 *
 * @param testClockEnabled `TEST_CLOCK_ENABLED` of the environment.
 * @param base The clock a test passed, or the system clock.
 * @returns `clock` and `testClock` of `AppServices`.
 */
export function selectClock(
  testClockEnabled: boolean,
  base: Clock = systemClock,
): { clock: Clock; testClock: OffsetClock | null } {
  if (!testClockEnabled) {
    return { clock: base, testClock: null }
  }
  const testClock = createOffsetClock(base)
  return { clock: testClock, testClock }
}

/**
 * Builds the service container shared by routes and the domain event agent. The API process
 * builds it in `buildServerWithServices`, and the worker process (`worker.ts`) builds its own.
 *
 * The clock is the one `selectClock` picks: the API's routes and its in-process domain event
 * agent share it, offset included. Each call creates the metrics of its process
 * (`createAppMetrics`), with a gauge of the shared pool's connections; a collector that fails is
 * logged as `metrics_collector_failed`. The default readiness check is
 * `createDatabaseReadinessCheck` on the shared pool.
 *
 * @param options The game config, and optional dependency overrides used by tests.
 * @param logger Logger for services: the Fastify logger in the API, a pino logger in the worker.
 * @returns Service container.
 */
export function createAppServices(options: BuildServerOptions, logger: AppLogger): AppServices {
  const metrics = createAppMetrics({
    pool,
    onCollectorError: (collector, error) =>
      logger.error({ err: error, collector }, 'metrics_collector_failed'),
  })
  const { clock, testClock } = selectClock(env.TEST_CLOCK_ENABLED, options.clock)
  return {
    db,
    logger,
    clock,
    testClock,
    env,
    ...createStationPorts(db),
    idempotencyKeys: new DrizzleIdempotencyKeys(),
    liveUpdateStreams:
      options.liveUpdateStreams ?? createLiveUpdateStreams(env, { db, clock, logger }),
    checkReadiness: options.checkReadiness ?? createDatabaseReadinessCheck(pool),
    metrics,
    chatModerator: options.chatModerator ?? createChatModerator(env, logger, metrics),
    verifyGoogleIdToken: options.verifyGoogleIdToken ?? createDefaultVerifyGoogleIdToken(env),
    catalog: options.catalog,
    miningDockRig: options.miningDockRig,
    stationRules: options.stationRules,
    scannerRules: options.scannerRules,
    tradeDock: options.tradeDock,
    netWorthValuation: options.netWorthValuation,
    domainEventHandlers: buildGameDomainEventHandlerRegistry(),
  }
}
