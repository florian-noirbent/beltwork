import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { LiveUpdateHandlers, LiveUpdateSource } from '../infra/live-update-listener.js'
import { createTestLogger } from '../test/testLogger.js'
import {
  LiveUpdateStreams,
  STREAM_RETRY_MS,
  type LiveUpdateStreamsSettings,
  type OpenStreamRequest,
} from './live-update-streams.js'

const settings: LiveUpdateStreamsSettings = {
  maxPerPlayer: 2,
  maxTotal: 3,
  heartbeatMs: 1_000,
}

/** A source of updates driven by the test. */
function createFakeSource() {
  let handlers: LiveUpdateHandlers | null = null
  const source = {
    ensureListening: vi.fn(() => Promise.resolve()),
    close: vi.fn(() => Promise.resolve()),
  } satisfies LiveUpdateSource
  return {
    source,
    create: (given: LiveUpdateHandlers) => {
      handlers = given
      return source
    },
    get handlers(): LiveUpdateHandlers {
      if (handlers === null) {
        throw new Error('the streams did not create their source')
      }
      return handlers
    },
  }
}

/** A response body that records what is written to it. */
function createSink() {
  const messages: string[] = []
  let ended = false
  return {
    sink: {
      write: (message: string) => {
        messages.push(message)
      },
      end: () => {
        ended = true
      },
    },
    messages,
    /** The messages after the `retry:` field, which every stream starts with. */
    events: () => messages.slice(1).filter((message) => !message.startsWith(':')),
    get ended() {
      return ended
    },
  }
}

let fake: ReturnType<typeof createFakeSource>
let streams: LiveUpdateStreams
const logger = createTestLogger()

/**
 * Opens a stream of a player whose session stays valid unless `isAuthorized` says otherwise.
 *
 * @returns The sink and the result of `open`.
 */
async function openStream(
  playerId: string,
  isAuthorized: OpenStreamRequest['isAuthorized'] = () => Promise.resolve(true),
) {
  const body = createSink()
  const result = await streams.open({ playerId, sink: body.sink, isAuthorized })
  return { body, result }
}

beforeEach(() => {
  vi.useFakeTimers()
  fake = createFakeSource()
  streams = new LiveUpdateStreams(settings, fake.create, logger)
})

afterEach(async () => {
  await streams.close()
  vi.useRealTimers()
})

describe('LiveUpdateStreams', () => {
  it('listens before the first stream opens, and starts each stream with the retry delay', async () => {
    expect(fake.source.ensureListening).not.toHaveBeenCalled()

    const { body, result } = await openStream('player-a')

    expect(result.opened).toBe(true)
    expect(fake.source.ensureListening).toHaveBeenCalledTimes(1)
    expect(body.messages).toEqual([`retry: ${STREAM_RETRY_MS}\n\n`])
    expect(streams.size).toBe(1)
  })

  it('fails to open when the source cannot listen, and holds no stream', async () => {
    fake.source.ensureListening.mockRejectedValueOnce(new Error('database down'))

    await expect(openStream('player-a')).rejects.toThrow('database down')
    expect(streams.size).toBe(0)
  })

  it("sends a journal update to the player's streams only", async () => {
    const first = await openStream('player-a')
    const second = await openStream('player-a')
    const other = await openStream('player-b')

    fake.handlers.onUpdate({ kind: 'journal', playerId: 'player-a' })

    expect(first.body.events()).toEqual(['event: journal\ndata: {}\n\n'])
    expect(second.body.events()).toEqual(['event: journal\ndata: {}\n\n'])
    expect(other.body.events()).toEqual([])
  })

  it('sends each chat message at once to every stream, as its own to its author only', async () => {
    const a = await openStream('player-a')
    const b = await openStream('player-b')

    const message = { author_name: 'Ada', body: 'hello', sent_at: '2026-03-11T18:00:00.000Z' }
    for (const id of [1, 2]) {
      fake.handlers.onUpdate({
        kind: 'chat',
        authorId: 'player-a',
        message: { id, ...message },
        previousId: id === 1 ? null : id - 1,
      })
    }

    const eventsFor = (isOwn: boolean) =>
      [
        { message: { id: 1, ...message, is_own: isOwn }, previous_id: null },
        { message: { id: 2, ...message, is_own: isOwn }, previous_id: 1 },
      ].map((data) => `event: chat\ndata: ${JSON.stringify(data)}\n\n`)
    expect(a.body.events()).toEqual(eventsFor(true))
    expect(b.body.events()).toEqual(eventsFor(false))
    // The id of the author never reaches a browser.
    expect(b.body.events().join('')).not.toContain('player-a')
  })

  it('refuses a stream over the limit of the player, and over the limit of the process', async () => {
    await openStream('player-a')
    const second = await openStream('player-a')
    expect((await openStream('player-a')).result.opened).toBe(false)

    await openStream('player-b')
    expect(streams.size).toBe(settings.maxTotal)
    expect((await openStream('player-c')).result.opened).toBe(false)

    // A closed stream frees its place.
    if (second.result.opened) {
      second.result.close()
    }
    expect((await openStream('player-a')).result.opened).toBe(true)
  })

  it('counts the streams that opened while the source connected', async () => {
    let connected: () => void = () => {}
    const connecting = new Promise<void>((resolve) => {
      connected = resolve
    })
    fake.source.ensureListening.mockImplementation(() => connecting)
    const pending = [openStream('player-a'), openStream('player-a'), openStream('player-a')]
    connected()
    const results = await Promise.all(pending)

    expect(results.map(({ result }) => result.opened)).toEqual([true, true, false])
  })

  it('sends a heartbeat and checks the session at every interval, and closes when it ended', async () => {
    let authorized = true
    const isAuthorized = vi.fn(() => Promise.resolve(authorized))
    const { body } = await openStream('player-a', isAuthorized)

    await vi.advanceTimersByTimeAsync(settings.heartbeatMs)
    expect(body.messages.at(-1)).toBe(': heartbeat\n\n')
    expect(isAuthorized).toHaveBeenCalledTimes(1)
    expect(body.ended).toBe(false)

    authorized = false
    await vi.advanceTimersByTimeAsync(settings.heartbeatMs)
    expect(body.ended).toBe(true)
    expect(streams.size).toBe(0)

    // A closed stream checks nothing more and receives nothing more.
    await vi.advanceTimersByTimeAsync(settings.heartbeatMs * 3)
    fake.handlers.onUpdate({ kind: 'journal', playerId: 'player-a' })
    expect(isAuthorized).toHaveBeenCalledTimes(2)
    expect(body.events()).toEqual([])
  })

  it('closes a stream whose session check fails, and logs why', async () => {
    const { body } = await openStream('player-a', () => Promise.reject(new Error('database down')))

    await vi.advanceTimersByTimeAsync(settings.heartbeatMs)

    expect(body.ended).toBe(true)
    expect(logger.warn).toHaveBeenCalledWith(
      { err: expect.any(Error) as Error },
      'live_update_stream_auth_failed',
    )
  })

  it('does not start a second session check while one runs', async () => {
    const isAuthorized = vi.fn(() => new Promise<boolean>(() => {}))
    const { body } = await openStream('player-a', isAuthorized)

    await vi.advanceTimersByTimeAsync(settings.heartbeatMs * 3)

    expect(isAuthorized).toHaveBeenCalledTimes(1)
    expect(body.messages.filter((message) => message.startsWith(':'))).toHaveLength(3)
  })

  it('closes a stream when its client leaves, once', async () => {
    const { body, result } = await openStream('player-a')
    if (!result.opened) {
      throw new Error('the stream did not open')
    }

    result.close()
    result.close()

    expect(body.ended).toBe(true)
    expect(streams.size).toBe(0)
  })

  it('closes every stream when the source loses its connection, so the browsers open them again', async () => {
    const a = await openStream('player-a')
    const b = await openStream('player-b')

    fake.handlers.onLost()

    expect([a.body.ended, b.body.ended]).toEqual([true, true])
    expect(streams.size).toBe(0)
    expect((await openStream('player-a')).result.opened).toBe(true)
    expect(fake.source.ensureListening).toHaveBeenCalledTimes(3)
  })

  it('ends every stream and the source when it closes', async () => {
    const { body } = await openStream('player-a')

    await streams.close()

    expect(body.ended).toBe(true)
    expect(fake.source.close).toHaveBeenCalledTimes(1)
    expect(vi.getTimerCount()).toBe(0)
  })
})
