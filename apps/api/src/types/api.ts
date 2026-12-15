/**
 * Types internal to the API: server options, the service container and auth helpers.
 *
 * HTTP request and response types are not declared here: they are inferred from the schemas of
 * `@beltwork/contracts`.
 */
import type { FastifyBaseLogger } from 'fastify'
import type { Ledger, LedgerQueries } from '../application/ports/ledger.js'
import type { StationRepository } from '../application/ports/station-repository.js'
import type { Clock } from '../clock.js'
import type { Database, Tx } from '../db/client.js'
import type { env } from '../config.js'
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
 * Services shared by routes and the domain events agent. `catalog` and `miningDockRig` come from
 * `loadApiGameConfig`, called once at boot (see `ApiGameConfig`). `clock` is the only source of
 * the current time (see `Clock`). `stationRepository` reads and writes the station aggregate, and
 * `ledger` the accounts and entries of the double-entry ledger, inside a transaction of `db`; both
 * are stateless, so one instance serves every request.
 */
export type AppServices = ApiGameConfig & {
  db: Database
  logger: AppLogger
  clock: Clock
  env: typeof env
  stationRepository: StationRepository<Tx>
  ledger: Ledger<Tx> & LedgerQueries<Tx>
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
