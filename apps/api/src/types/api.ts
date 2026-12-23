/**
 * Types internal to the API: server options, the service container and auth helpers.
 *
 * HTTP request and response types are not declared here: they are inferred from the schemas of
 * `@beltwork/contracts`.
 */
import type { FastifyBaseLogger } from 'fastify'
import type { ChatModerator } from '../application/ports/chat-moderator.js'
import type { IdempotencyKeys } from '../application/ports/idempotency-keys.js'
import type { Ledger, LedgerQueries } from '../application/ports/ledger.js'
import type { StationJournal } from '../application/ports/station-journal.js'
import type { StationNetWorths } from '../application/ports/station-net-worths.js'
import type { StationRepository } from '../application/ports/station-repository.js'
import type { StationTransactions } from '../application/ports/station-transactions.js'
import type { StationWakeSchedule } from '../application/ports/station-wake-schedule.js'
import type { Clock, OffsetClock } from '../clock.js'
import type { Database, Tx } from '../db/client.js'
import type { env } from '../config.js'
import type { LiveUpdateStreams } from '../http/live-update-streams.js'
import type { ApiGameConfig } from '../game-config.js'
import type { AppMetrics } from '../observability/app-metrics.js'
import type { DomainEventHandlerRegistry } from '../services/domain-events/types.js'

export type GoogleIdentityClaims = {
  sub: string
  email: string
  name: string
  emailVerified: boolean
}

export type VerifyGoogleIdToken = (idToken: string) => Promise<GoogleIdentityClaims>

/**
 * Server dependencies: the game config, loaded once at boot by `loadApiGameConfig`, and optional
 * overrides for tests and local harnesses.
 */
export type BuildServerOptions = ApiGameConfig & {
  checkReadiness?: () => Promise<void>
  verifyGoogleIdToken?: VerifyGoogleIdToken
  /** Source of the current time. Defaults to the system clock. */
  clock?: Clock
  /** The live update streams. Defaults to `createLiveUpdateStreams` with the environment's limits. */
  liveUpdateStreams?: LiveUpdateStreams
  /**
   * Whether the metrics of the process report the shared world (the event backlog and the ledger).
   * Defaults to `true`. The bots process turns it off, so that only the API reports them.
   */
  reportsWorldMetrics?: boolean
  /**
   * Checks every message posted through this server. Defaults to `createChatModerator`, which the
   * environment sets: Jev everywhere but in test, unless `CHAT_MODERATION_ENABLED` is `false`.
   */
  chatModerator?: ChatModerator
}

export type ResolvedAuthSession = {
  sessionId: string
  playerId: string
}

/**
 * Logger used by services. In the server it is the Fastify (pino) logger, so log lines carry the
 * same format and level settings as request logs.
 */
export type AppLogger = Pick<FastifyBaseLogger, 'debug' | 'info' | 'warn' | 'error'>

/**
 * Services shared by routes and the domain events agent. `catalog`, `miningDockRig`,
 * `stationRules`, `scannerRules` and `tradeDock` come from `loadApiGameConfig`, called once at boot (see `ApiGameConfig`).
 * `clock` is the only source of the current time (see `Clock`), and `testClock` the handle that moves it in the end-to-end stack. The four station ports are the adapters of the settle sequence
 * (`application/settle-station.ts`): `stationTransactions` opens transactions of `db` and takes
 * the station lock, `stationRepository` reads and writes the station aggregate, `stationJournal`
 * writes the player's journal and `stationWakeSchedule` the station's wake row. They are
 * stateless, so one instance of each serves every request (`createStationPorts`). `ledger` reads
 * and writes the accounts and entries of the double-entry ledger inside a transaction of `db`; it
 * is stateless too, and `createStationPorts` builds it with the station repository, which posts
 * the transit releases of trade trips through it. `stationNetWorths` stores the net worth of each
 * station, which the settle writes (ADR-0012). `idempotencyKeys` stores the responses of the
 * idempotent commands (roadmap item `P1-10`), also stateless.
 */
export type AppServices = ApiGameConfig & {
  db: Database
  logger: AppLogger
  clock: Clock
  /**
   * The same clock as `clock` when `TEST_CLOCK_ENABLED` is on, through which
   * `POST /v1/test/clock/advance` moves it forward (roadmap item `P8-04`); `null` otherwise, and
   * then that route is not registered.
   */
  testClock: OffsetClock | null
  env: typeof env
  stationTransactions: StationTransactions<Tx>
  stationRepository: StationRepository<Tx>
  stationJournal: StationJournal<Tx>
  stationWakeSchedule: StationWakeSchedule<Tx>
  ledger: Ledger<Tx> & LedgerQueries<Tx>
  stationNetWorths: StationNetWorths<Tx>
  idempotencyKeys: IdempotencyKeys<Tx>
  /**
   * The live update streams of this process (`GET /v1/stream`, ADR-0014), built by
   * `createLiveUpdateStreams`. It connects to the database only when the first stream opens, so
   * the worker, which builds the same container, never does.
   */
  liveUpdateStreams: LiveUpdateStreams
  /** Checks the text of a player's chat message before `postChatMessage` stores it. */
  chatModerator: ChatModerator
  /**
   * Resolves when the process may receive traffic. Throws `NotReadyError` with the reason
   * `GET /ready` reports, or any other error for `check_failed`.
   */
  checkReadiness: () => Promise<void>
  verifyGoogleIdToken: VerifyGoogleIdToken
  /** Metrics of this process, rendered by `GET /metrics` (and the worker's metrics server). */
  metrics: AppMetrics
  domainEventHandlers?: DomainEventHandlerRegistry<AppServices>
}
