import { Client } from 'pg'
import type { AppLogger } from '../types/api.js'
import { decodeLiveUpdate, LIVE_UPDATE_CHANNEL, type LiveUpdate } from './live-update-channel.js'

/** A notification as `pg` gives it. */
export type Notification = { channel: string; payload?: string }

/**
 * What the listener needs from a database connection: the part of `pg.Client` it uses, so tests
 * can pass a stand-in.
 */
export interface NotificationConnection {
  connect(): Promise<unknown>
  query(text: string): Promise<unknown>
  end(): Promise<void>
  on(event: 'notification', listener: (notification: Notification) => void): unknown
  on(event: 'error', listener: (error: Error) => void): unknown
  on(event: 'end', listener: () => void): unknown
}

/** What `PgLiveUpdateListener` calls back. */
export type LiveUpdateHandlers = {
  /** Called for each notification of `LIVE_UPDATE_CHANNEL` whose payload decodes. */
  onUpdate: (update: LiveUpdate) => void
  /**
   * Called once when the connection that listened is lost, after the listener has forgotten it.
   * The notifications sent while no connection listens are lost, so the caller must assume that
   * anything may have changed.
   */
  onLost: () => void
}

/**
 * Milliseconds between two probes of the listening connection, and the time a probe may take. A
 * transport setting, not a game rule.
 */
export const LIVE_UPDATE_LISTENER_PROBE_MS = 30_000

/** The settings of `PgLiveUpdateListener`. */
export type LiveUpdateListenerSettings = LiveUpdateHandlers & {
  /** Opens a new connection that is not yet connected. */
  createConnection: () => NotificationConnection
  logger: AppLogger
  /**
   * Milliseconds between two probes of the connection, and the time one may take. Defaults to
   * `LIVE_UPDATE_LISTENER_PROBE_MS`.
   */
  probeMs?: number
}

/** The source of live updates that `LiveUpdateStreams` reads. */
export interface LiveUpdateSource {
  /**
   * Resolves once the source listens. It connects on the first call, and again after the
   * connection was lost; calls made while it connects share that attempt.
   *
   * @throws The error of the connection when it cannot listen.
   */
  ensureListening(): Promise<void>
  /** Stops listening and closes the connection, if any. */
  close(): Promise<void>
}

/**
 * Creates the connection of `PgLiveUpdateListener` for a database: a `pg.Client` of its own,
 * outside the shared pool, since it stays checked out for as long as it listens.
 *
 * @param connectionString The database URL of the process (`activeDatabaseUrl`).
 * @returns A factory of new connections.
 */
export function pgNotificationConnection(connectionString: string): () => NotificationConnection {
  return () => new Client({ connectionString })
}

/**
 * Listens to `LIVE_UPDATE_CHANNEL` on a dedicated PostgreSQL connection (ADR-0014). It connects
 * lazily, on the first `ensureListening`, and holds the connection until `close`. A lost
 * connection (PostgreSQL restarted, the backend terminated) is logged as
 * `live_update_listener_lost` and reported once through `onLost`; the next `ensureListening`
 * connects again. A notification whose payload does not decode is logged and dropped.
 *
 * A connection that only listens sends nothing, so one that died without a word (a network
 * device dropped the idle connection, the database host vanished) would look alive for ever while
 * no notification arrives. The listener therefore probes it: every `probeMs` after the last answer
 * it runs `SELECT 1`, and a probe that fails or takes longer than `probeMs` loses the connection
 * like an error does.
 */
export class PgLiveUpdateListener implements LiveUpdateSource {
  private connection: NotificationConnection | null = null
  private connecting: Promise<void> | null = null
  private probeTimer: ReturnType<typeof setTimeout> | null = null
  private closed = false

  constructor(private readonly settings: LiveUpdateListenerSettings) {}

  ensureListening(): Promise<void> {
    if (this.closed) {
      return Promise.reject(new Error('the live update listener is closed'))
    }
    if (this.connection !== null) {
      return Promise.resolve()
    }
    this.connecting ??= this.connect().finally(() => {
      this.connecting = null
    })
    return this.connecting
  }

  async close(): Promise<void> {
    this.closed = true
    this.stopProbe()
    await this.connecting?.catch(() => {})
    const connection = this.connection
    this.connection = null
    await connection?.end().catch(() => {})
  }

  private async connect(): Promise<void> {
    const connection = this.settings.createConnection()
    let lost = false
    const loseConnection = (error?: Error) => {
      if (lost) {
        return
      }
      lost = true
      if (this.connection !== connection) {
        return
      }
      this.connection = null
      this.stopProbe()
      this.settings.logger.warn({ err: error }, 'live_update_listener_lost')
      void connection.end().catch(() => {})
      this.settings.onLost()
    }

    connection.on('notification', (notification) => {
      if (notification.channel !== LIVE_UPDATE_CHANNEL) {
        return
      }
      const update = decodeLiveUpdate(notification.payload)
      if (update === null) {
        this.settings.logger.warn(
          { payload: notification.payload },
          'live_update_notification_invalid',
        )
        return
      }
      this.settings.onUpdate(update)
    })
    connection.on('error', (error) => loseConnection(error))
    connection.on('end', () => loseConnection())

    try {
      await connection.connect()
      await connection.query(`LISTEN ${LIVE_UPDATE_CHANNEL}`)
    } catch (error) {
      lost = true
      await connection.end().catch(() => {})
      throw error
    }

    // The connection ended while it connected, without failing the `LISTEN`.
    if (lost) {
      await connection.end().catch(() => {})
      throw new Error('the live update listener lost its connection while it connected')
    }
    if (this.closed) {
      lost = true
      await connection.end().catch(() => {})
      throw new Error('the live update listener is closed')
    }
    this.connection = connection
    this.scheduleProbe(connection, loseConnection)
    this.settings.logger.info('live_update_listener_started')
  }

  private stopProbe(): void {
    if (this.probeTimer !== null) {
      clearTimeout(this.probeTimer)
      this.probeTimer = null
    }
  }

  /** Probes `connection` after `probeMs`, and again after each probe it answers. */
  private scheduleProbe(
    connection: NotificationConnection,
    loseConnection: (error?: Error) => void,
  ): void {
    const probeMs = this.settings.probeMs ?? LIVE_UPDATE_LISTENER_PROBE_MS
    this.probeTimer = setTimeout(() => {
      this.probeTimer = null
      let deadline: ReturnType<typeof setTimeout> | undefined
      const late = new Promise<never>((_resolve, reject) => {
        deadline = setTimeout(
          () => reject(new Error('the live update listener connection did not answer')),
          probeMs,
        )
      })
      Promise.race([connection.query('SELECT 1'), late])
        .then(() => {
          if (this.connection === connection) {
            this.scheduleProbe(connection, loseConnection)
          }
        })
        .catch((error: unknown) => {
          loseConnection(error instanceof Error ? error : new Error(String(error)))
        })
        .finally(() => clearTimeout(deadline))
    }, probeMs)
  }
}
