import type { GameCatalog } from '@beltwork/game-config'
import { createOffsetClock, systemClock, type Clock, type OffsetClock } from './clock.js'
import { env } from './config.js'
import { databaseUrl, db, pool, type Database } from './db/client.js'
import { createDatabaseReadinessCheck } from './db/readiness.js'
import type { Env } from './env-schema.js'
import { LiveUpdateStreams } from './http/live-update-streams.js'
import { createAppleSignIn } from './infra/apple-sign-in.js'
import { createAppStores } from './infra/app-stores.js'
import { DrizzleAsteroidLocks } from './infra/asteroid-locks.js'
import { createChatModerator } from './infra/chat-moderator.js'
import { DrizzleIdempotencyKeys } from './infra/idempotency-keys.js'
import { PgLiveUpdateListener, pgNotificationConnection } from './infra/live-update-listener.js'
import { DrizzleLedger } from './infra/ledger.js'
import { createPaymentProvider } from './infra/stripe-payments.js'
import { createEmailSender } from './infra/smtp-email.js'
import { DrizzleStationJournal } from './infra/station-journal.js'
import { DrizzleStationNetWorths } from './infra/station-net-worths.js'
import { DrizzleStationTransactions } from './infra/station-transactions.js'
import { DrizzleStationWakeSchedule } from './infra/station-wake-schedule.js'
import { DrizzleStationRepository } from './infra/station.repository.js'
import { mapRules } from './map/config.js'
import { createAppMetrics } from './observability/app-metrics.js'
import { buildGameDomainEventHandlerRegistry } from './services/domain-events/game-domain-event-registry.js'
import { findActiveSessionIds } from './services/session.service.js'
import type { AppLogger, AppServices, BuildServerOptions } from './types/api.js'
import { createDefaultVerifyGoogleIdToken } from './utils/google.js'

export function createStationPorts(
  database: Database,
  catalog: GameCatalog,
): Pick<
  AppServices,
  | 'stationTransactions'
  | 'stationRepository'
  | 'asteroidLocks'
  | 'stationJournal'
  | 'stationWakeSchedule'
  | 'ledger'
  | 'stationNetWorths'
> {
  const ledger = new DrizzleLedger()
  return {
    stationTransactions: new DrizzleStationTransactions(database),
    stationRepository: new DrizzleStationRepository(ledger),
    asteroidLocks: new DrizzleAsteroidLocks(mapRules(catalog).worldBounds),
    stationJournal: new DrizzleStationJournal(),
    stationWakeSchedule: new DrizzleStationWakeSchedule(),
    ledger,
    stationNetWorths: new DrizzleStationNetWorths(),
  }
}

/**
 * Nothing connects until the first stream opens, so the worker and most tests never open that
 * connection.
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
 * With `TEST_CLOCK_ENABLED` on, the clock is an `OffsetClock`, which the test route also gets as
 * its handle.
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
 * The service container of the API process and of the worker. Each call creates the metrics of its
 * process.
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
    ...createStationPorts(db, options.catalog),
    idempotencyKeys: new DrizzleIdempotencyKeys(),
    liveUpdateStreams:
      options.liveUpdateStreams ?? createLiveUpdateStreams(env, { db, clock, logger }),
    checkReadiness: options.checkReadiness ?? createDatabaseReadinessCheck(pool),
    metrics,
    chatModerator: options.chatModerator ?? createChatModerator(env, logger, metrics),
    payments: options.payments === undefined ? createPaymentProvider(env) : options.payments,
    appStores: options.appStores ?? createAppStores(env, clock),
    email: options.email === undefined ? createEmailSender(env) : options.email,
    verifyGoogleIdToken: options.verifyGoogleIdToken ?? createDefaultVerifyGoogleIdToken(env),
    appleSignIn: options.appleSignIn === undefined ? createAppleSignIn(env) : options.appleSignIn,
    catalog: options.catalog,
    miningDockRig: options.miningDockRig,
    stationRules: options.stationRules,
    scannerRules: options.scannerRules,
    tradeDock: options.tradeDock,
    netWorthValuation: options.netWorthValuation,
    domainEventHandlers: buildGameDomainEventHandlerRegistry(),
  }
}
