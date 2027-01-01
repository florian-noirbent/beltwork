/**
 * Types internal to the API. The HTTP request and response types are inferred from the schemas of
 * `@beltwork/contracts`.
 */
import type { FastifyBaseLogger } from 'fastify'
import type { AsteroidLocks } from '../application/ports/asteroid-locks.js'
import type { ChatModerator } from '../application/ports/chat-moderator.js'
import type { EmailSender } from '../application/ports/email.js'
import type { IdempotencyKeys } from '../application/ports/idempotency-keys.js'
import type { Ledger, LedgerQueries } from '../application/ports/ledger.js'
import type { AppStore } from '@beltwork/contracts'
import type { AppStoreProvider } from '../application/ports/app-stores.js'
import type { PaymentProvider } from '../application/ports/payments.js'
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
  emailVerified: boolean
}

export type AppleIdentityClaims = {
  sub: string
  /** `null` unless Apple proves it. */
  email: string | null
}

/** Where the player signs in with Apple. Apple knows the app and the website by different ids. */
export type AppleClient = 'app' | 'web'

/** What `revokeAccess` takes. Apple accepts a token only from the client that it gave it to. */
export type AppleAccess = { client: AppleClient; refreshToken: string }

/** Sign in with Apple. */
export type AppleSignIn = {
  /** Takes the tokens of both clients. */
  verifyIdentityToken: (identityToken: string) => Promise<AppleIdentityClaims>
  /**
   * The code comes from a new sign-in to an Apple account, which must be one of `subs`. It works once,
   * within five minutes.
   */
  exchangeCode: (
    authorizationCode: string,
    client: AppleClient,
    subs: readonly string[],
  ) => Promise<AppleAccess>
  /** Ends the game's access to the Apple account. */
  revokeAccess: (access: AppleAccess) => Promise<void>
}

export type VerifyGoogleIdToken = (idToken: string) => Promise<GoogleIdentityClaims>

/** The game config, and optional overrides for tests. */
export type BuildServerOptions = ApiGameConfig & {
  checkReadiness?: () => Promise<void>
  verifyGoogleIdToken?: VerifyGoogleIdToken
  /** `createAppleSignIn` by default. */
  appleSignIn?: AppleSignIn | null
  clock?: Clock
  /** `createLiveUpdateStreams` with the environment's limits by default. */
  liveUpdateStreams?: LiveUpdateStreams
  /**
   * Whether the metrics report the shared world (the event backlog and the ledger). `true` by
   * default. The bots process turns it off, so that only the API reports them.
   */
  reportsWorldMetrics?: boolean
  /** `createChatModerator` by default. */
  chatModerator?: ChatModerator
  /** `createPaymentProvider` by default. */
  payments?: PaymentProvider | null
  /** `createAppStores` by default. */
  appStores?: AppStores
  /** `createEmailSender` by default. */
  email?: EmailSender | null
}

/** `null` for a store without its settings. */
export type AppStores = Readonly<Record<AppStore, AppStoreProvider | null>>

export type ResolvedAuthSession = {
  sessionId: string
  playerId: string
}

/** In the server it is the Fastify (pino) logger. */
export type AppLogger = Pick<FastifyBaseLogger, 'debug' | 'info' | 'warn' | 'error'>

/**
 * The services that routes and the domain events agent share. The repositories and stores are
 * stateless, so one instance of each serves every request.
 */
export type AppServices = ApiGameConfig & {
  db: Database
  logger: AppLogger
  clock: Clock
  /** The same clock as `clock` when `TEST_CLOCK_ENABLED` is on, otherwise `null`. */
  testClock: OffsetClock | null
  env: typeof env
  stationTransactions: StationTransactions<Tx>
  stationRepository: StationRepository<Tx>
  asteroidLocks: AsteroidLocks<Tx>
  stationJournal: StationJournal<Tx>
  stationWakeSchedule: StationWakeSchedule<Tx>
  ledger: Ledger<Tx> & LedgerQueries<Tx>
  stationNetWorths: StationNetWorths<Tx>
  idempotencyKeys: IdempotencyKeys<Tx>
  /** It connects to the database only when the first stream opens, so the worker never does. */
  liveUpdateStreams: LiveUpdateStreams
  chatModerator: ChatModerator
  /** `null` without the provider's keys. */
  payments: PaymentProvider | null
  appStores: AppStores
  /** `null` without the settings of an SMTP server. */
  email: EmailSender | null
  /**
   * Throws `NotReadyError` with the reason that `GET /ready` reports, or any other error for
   * `check_failed`.
   */
  checkReadiness: () => Promise<void>
  verifyGoogleIdToken: VerifyGoogleIdToken
  /** `null` without its settings. */
  appleSignIn: AppleSignIn | null
  metrics: AppMetrics
  domainEventHandlers?: DomainEventHandlerRegistry<AppServices>
}
