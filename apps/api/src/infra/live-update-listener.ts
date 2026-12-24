import { Client } from 'pg'
import type { AppLogger } from '../types/api.js'
import { decodeLiveUpdate, LIVE_UPDATE_CHANNEL, type LiveUpdate } from './live-update-channel.js'

type Notification = { channel: string; payload?: string }

export interface NotificationConnection {
  connect(): Promise<unknown>
  query(text: string): Promise<unknown>
  end(): Promise<void>
  on(event: 'notification', listener: (notification: Notification) => void): unknown
  on(event: 'error', listener: (error: Error) => void): unknown
  on(event: 'end', listener: () => void): unknown
}

export type LiveUpdateHandlers = {
  /** For each notification whose payload decodes. */
  onUpdate: (update: LiveUpdate) => void
  /**
   * Called once when the connection is lost. Notifications sent while no connection listens are
   * lost too, so the caller must assume that anything may have changed.
   */
  onLost: () => void
}

/** Between two probes of the listening connection, and the most that one may take. */
const LIVE_UPDATE_LISTENER_PROBE_MS = 30_000

type LiveUpdateListenerSettings = LiveUpdateHandlers & {
  createConnection: () => NotificationConnection
  logger: AppLogger
  /** `LIVE_UPDATE_LISTENER_PROBE_MS` by default. */
  probeMs?: number
}

export interface LiveUpdateSource {
  /**
   * Connects on the first call and again after the connection was lost. Calls made while it
   * connects share that attempt.
   */
  ensureListening(): Promise<void>
  close(): Promise<void>
}

/** Outside the shared pool, since it stays checked out for as long as it listens. */
export function pgNotificationConnection(connectionString: string): () => NotificationConnection {
  return () => new Client({ connectionString })
}

/**
 * Listens to `LIVE_UPDATE_CHANNEL` on a connection of its own (ADR-0014), from the first
 * `ensureListening` until `close`. A connection that only listens sends nothing, so one that died
 * without a word would look alive for ever: the listener probes it with `SELECT 1`.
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

  /** Repeats after each answered probe. */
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
