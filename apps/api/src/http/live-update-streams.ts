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
  /** Milliseconds between two heartbeats (`STREAM_HEARTBEAT_MS`). */
  heartbeatMs: number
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
  /** The session that opened the stream, which is checked again at every heartbeat. */
  sessionId: string
  sink: StreamSink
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

/** Returns those of the given sessions that are still active. */
export type FindActiveSessions = (sessionIds: string[]) => Promise<ReadonlySet<string>>

/**
 * The live update streams of one API process (ADR-0014). It pushes what the `LiveUpdateSource`
 * announces: a `journal` update to the streams of its player, a `chat` update to every stream.
 *
 * One timer, which runs only while a stream is open, sends the heartbeats and checks the sessions
 * of all streams with one query. A stream closes when its session ended or the check failed, and
 * every stream closes when the source loses its connection, since updates may have been missed.
 */
export class LiveUpdateStreams {
  /** The open streams by player. A player without one has no entry. */
  private readonly streamsByPlayer = new Map<string, Set<OpenStreamRequest>>()
  private openCount = 0
  private heartbeat: ReturnType<typeof setInterval> | null = null
  private checking = false
  private readonly source: LiveUpdateSource

  /**
   * @param settings Limits and timings.
   * @param createSource Builds the source of updates with the handlers it must call.
   * @param findActiveSessions Checks the sessions of the open streams at each heartbeat.
   * @param logger Logger of the process.
   */
  constructor(
    private readonly settings: LiveUpdateStreamsSettings,
    createSource: (handlers: LiveUpdateHandlers) => LiveUpdateSource,
    private readonly findActiveSessions: FindActiveSessions,
    private readonly logger: AppLogger,
  ) {
    this.source = createSource({
      onUpdate: (update) => this.dispatch(update),
      onLost: () => this.closeStreams(this.openStreams()),
    })
  }

  /** The number of open streams. */
  get size(): number {
    return this.openCount
  }

  /**
   * Opens a stream for a session, once the source listens: an update committed after the stream
   * opened is pushed to it.
   *
   * @param request The player, the session and the response to write to.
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

    const stream = { ...request }
    const ofPlayer = this.streamsByPlayer.get(stream.playerId)
    if (ofPlayer) {
      ofPlayer.add(stream)
    } else {
      this.streamsByPlayer.set(stream.playerId, new Set([stream]))
    }
    this.openCount += 1
    this.heartbeat ??= setInterval(() => void this.beat(), this.settings.heartbeatMs)
    stream.sink.write(formatStreamRetry(STREAM_RETRY_MS))
    return { opened: true, close: () => this.closeStream(stream) }
  }

  /** Ends every stream and stops the source. Called when the server closes. */
  async close(): Promise<void> {
    this.closeStreams(this.openStreams())
    await this.source.close()
  }

  private hasRoomFor(playerId: string): boolean {
    const ofPlayer = this.streamsByPlayer.get(playerId)?.size ?? 0
    return this.openCount < this.settings.maxTotal && ofPlayer < this.settings.maxPerPlayer
  }

  private openStreams(): OpenStreamRequest[] {
    return [...this.streamsByPlayer.values()].flatMap((ofPlayer) => [...ofPlayer])
  }

  private dispatch(update: LiveUpdate): void {
    if (update.kind === 'journal') {
      const message = formatStreamEvent('journal', {})
      for (const stream of this.streamsByPlayer.get(update.playerId) ?? []) {
        stream.sink.write(message)
      }
      return
    }

    const eventFor = (isOwn: boolean) =>
      formatStreamEvent('chat', {
        message: { ...update.message, is_own: isOwn },
        previous_id: update.previousId,
      })
    const eventOfAuthor = eventFor(true)
    const eventOfOthers = eventFor(false)
    for (const [playerId, ofPlayer] of this.streamsByPlayer) {
      const event = playerId === update.authorId ? eventOfAuthor : eventOfOthers
      for (const stream of ofPlayer) {
        stream.sink.write(event)
      }
    }
  }

  /** Sends a heartbeat to every stream, then closes those whose session is no longer active. */
  private async beat(): Promise<void> {
    const streams = this.openStreams()
    const comment = formatStreamComment('heartbeat')
    for (const stream of streams) {
      stream.sink.write(comment)
    }
    // A check still running from an earlier heartbeat (a slow database) is not doubled.
    if (this.checking) {
      return
    }
    this.checking = true
    let active: ReadonlySet<string>
    try {
      active = await this.findActiveSessions([...new Set(streams.map((s) => s.sessionId))])
    } catch (error) {
      this.logger.warn({ err: error }, 'live_update_stream_auth_failed')
      active = new Set()
    } finally {
      this.checking = false
    }
    // Only the streams that were checked: one opened meanwhile waits for the next heartbeat.
    this.closeStreams(streams.filter((stream) => !active.has(stream.sessionId)))
  }

  private closeStreams(streams: readonly OpenStreamRequest[]): void {
    for (const stream of streams) {
      this.closeStream(stream)
    }
  }

  private closeStream(stream: OpenStreamRequest): void {
    const ofPlayer = this.streamsByPlayer.get(stream.playerId)
    if (!ofPlayer?.delete(stream)) {
      return
    }
    if (ofPlayer.size === 0) {
      this.streamsByPlayer.delete(stream.playerId)
    }
    this.openCount -= 1
    if (this.openCount === 0 && this.heartbeat !== null) {
      clearInterval(this.heartbeat)
      this.heartbeat = null
    }
    stream.sink.end()
  }
}
