import type { LiveUpdateHandlers, LiveUpdateSource } from '../infra/live-update-listener.js'
import type { LiveUpdate } from '../infra/live-update-channel.js'
import type { AppLogger } from '../types/api.js'
import { formatStreamComment, formatStreamEvent, formatStreamRetry } from './server-sent-events.js'

/**
 * Milliseconds the browser waits before it opens the stream again after it ended or broke (the
 * `retry:` field). A transport setting, not a game rule: the web app polls in the meantime.
 */
export const STREAM_RETRY_MS = 5_000

/** The limits and timings of `LiveUpdateStreams`, from the environment (`STREAM_*`). */
export type LiveUpdateStreamsSettings = {
  /** Open streams one player may hold at once (`STREAM_MAX_PER_PLAYER`). */
  maxPerPlayer: number
  /** Open streams this process holds at once, over all players (`STREAM_MAX_TOTAL`). */
  maxTotal: number
  /** Milliseconds between two heartbeats of a stream (`STREAM_HEARTBEAT_MS`). */
  heartbeatMs: number
  /** The least time between two `hub_prices` events (`STREAM_HUB_PRICES_INTERVAL_MS`). */
  hubPricesIntervalMs: number
}

/** Where a stream writes its messages: the body of the HTTP response. */
export type StreamSink = {
  write(message: string): void
  /** Ends the response. Called once, when the stream closes. */
  end(): void
}

/** What `LiveUpdateStreams.open` needs to open a stream. */
export type OpenStreamRequest = {
  /** The player of the session, whose `journal` updates the stream receives. */
  playerId: string
  sink: StreamSink
  /**
   * Checks the stream's session again, at every heartbeat. `false`, or a failure, closes
   * the stream: a session that ended (logout, expiry, a new sign-in) keeps no stream open.
   */
  isAuthorized: () => Promise<boolean>
}

/** The outcome of `LiveUpdateStreams.open`. */
export type OpenStreamResult =
  | {
      opened: true
      /** Closes the stream: the client went away. Closing twice does nothing. */
      close: () => void
    }
  | {
      /** The player, or the process, already holds as many streams as allowed. */
      opened: false
    }

/** One open stream. */
class OpenStream {
  private closed = false
  private checking = false
  private readonly heartbeat: ReturnType<typeof setInterval>

  constructor(
    readonly playerId: string,
    private readonly sink: StreamSink,
    private readonly isAuthorized: () => Promise<boolean>,
    heartbeatMs: number,
    private readonly onClose: (stream: OpenStream) => void,
    private readonly logger: AppLogger,
  ) {
    this.sink.write(formatStreamRetry(STREAM_RETRY_MS))
    this.heartbeat = setInterval(() => {
      void this.beat()
    }, heartbeatMs)
  }

  send(message: string): void {
    if (!this.closed) {
      this.sink.write(message)
    }
  }

  close(): void {
    if (this.closed) {
      return
    }
    this.closed = true
    clearInterval(this.heartbeat)
    this.onClose(this)
    this.sink.end()
  }

  /** Sends a heartbeat comment, then checks the session again. */
  private async beat(): Promise<void> {
    this.send(formatStreamComment('heartbeat'))
    // A check still running from the last heartbeat (a slow database) is not doubled.
    if (this.checking || this.closed) {
      return
    }
    this.checking = true
    let authorized: boolean
    try {
      authorized = await this.isAuthorized()
    } catch (error) {
      this.logger.warn({ err: error }, 'live_update_stream_auth_failed')
      authorized = false
    } finally {
      this.checking = false
    }
    if (!authorized) {
      this.close()
    }
  }
}

/**
 * The live update streams of one API process (ADR-0014): it opens and closes the Server-Sent Events
 * streams of the sessions, and pushes to them what the `LiveUpdateSource` (the `LISTEN` connection,
 * `PgLiveUpdateListener`) announces.
 *
 * - A stream starts with the `retry:` field (`STREAM_RETRY_MS`). Every `heartbeatMs` it sends a
 *   comment and checks its session again (`isAuthorized`); a stream whose session ended is
 *   closed.
 * - A `journal` update is sent as the `journal` event to the streams of its player only.
 * - A `hub_prices` update is sent as one `hub_prices` event to every stream: the first at once,
 *   and those that come within `hubPricesIntervalMs` of the last event together when that time
 *   ends, with the ids of every hub that changed.
 * - A `chat` update is sent as the `chat` event to every stream.
 * - When the source loses its connection, every stream is closed. The notifications sent while no
 *   connection listened are lost, and closing tells each browser to open the stream again, which
 *   makes it load its data again.
 * - A player holds at most `maxPerPlayer` streams and the process `maxTotal`; `open` refuses a
 *   further one.
 *
 * The source connects on the first `open`, and `close` (when the server closes) ends every stream
 * and the source, so that open streams do not hold the server's shutdown.
 */
export class LiveUpdateStreams {
  private readonly streams = new Set<OpenStream>()
  private readonly source: LiveUpdateSource
  private readonly pendingHubIds = new Set<string>()
  private hubPricesWindow: ReturnType<typeof setTimeout> | null = null

  /**
   * @param settings Limits and timings.
   * @param createSource Builds the source of updates with the handlers it must call.
   * @param logger Logger of the process.
   */
  constructor(
    private readonly settings: LiveUpdateStreamsSettings,
    createSource: (handlers: LiveUpdateHandlers) => LiveUpdateSource,
    private readonly logger: AppLogger,
  ) {
    this.source = createSource({
      onUpdate: (update) => this.dispatch(update),
      onLost: () => this.closeStreams(),
    })
  }

  /** The number of open streams. */
  get size(): number {
    return this.streams.size
  }

  /**
   * Opens a stream for a session, once the source listens: an update committed after the stream
   * opened is pushed to it.
   *
   * @param request The player, the response to write to and the session check.
   * @returns The stream's `close`, or `opened: false` when a limit is reached.
   * @throws The error of the source when it cannot listen.
   */
  async open(request: OpenStreamRequest): Promise<OpenStreamResult> {
    if (!this.hasRoomFor(request.playerId)) {
      return { opened: false }
    }
    await this.source.ensureListening()
    // Other streams may have opened while the source connected.
    if (!this.hasRoomFor(request.playerId)) {
      return { opened: false }
    }

    const stream = new OpenStream(
      request.playerId,
      request.sink,
      request.isAuthorized,
      this.settings.heartbeatMs,
      (closed) => this.streams.delete(closed),
      this.logger,
    )
    this.streams.add(stream)
    return { opened: true, close: () => stream.close() }
  }

  /** Ends every stream and stops the source. Called when the server closes. */
  async close(): Promise<void> {
    if (this.hubPricesWindow !== null) {
      clearTimeout(this.hubPricesWindow)
      this.hubPricesWindow = null
    }
    this.pendingHubIds.clear()
    this.closeStreams()
    await this.source.close()
  }

  private hasRoomFor(playerId: string): boolean {
    if (this.streams.size >= this.settings.maxTotal) {
      return false
    }
    let ofPlayer = 0
    for (const stream of this.streams) {
      if (stream.playerId === playerId) {
        ofPlayer += 1
      }
    }
    return ofPlayer < this.settings.maxPerPlayer
  }

  private dispatch(update: LiveUpdate): void {
    if (update.kind === 'journal') {
      const message = formatStreamEvent('journal', {})
      for (const stream of this.streams) {
        if (stream.playerId === update.playerId) {
          stream.send(message)
        }
      }
      return
    }

    if (update.kind === 'chat') {
      const message = formatStreamEvent('chat', {})
      for (const stream of this.streams) {
        stream.send(message)
      }
      return
    }

    this.pendingHubIds.add(update.hubId)
    if (this.hubPricesWindow === null) {
      this.flushHubPrices()
    }
  }

  /**
   * Sends the pending hub ids as one `hub_prices` event, then holds the next one back for
   * `hubPricesIntervalMs`. With nothing pending, the window closes.
   */
  private flushHubPrices(): void {
    if (this.pendingHubIds.size === 0) {
      this.hubPricesWindow = null
      return
    }
    const message = formatStreamEvent('hub_prices', { hub_ids: [...this.pendingHubIds].sort() })
    this.pendingHubIds.clear()
    for (const stream of this.streams) {
      stream.send(message)
    }
    this.hubPricesWindow = setTimeout(
      () => this.flushHubPrices(),
      this.settings.hubPricesIntervalMs,
    )
  }

  private closeStreams(): void {
    for (const stream of [...this.streams]) {
      stream.close()
    }
  }
}
