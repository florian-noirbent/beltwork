import { EventEmitter } from 'node:events'
import { sql } from 'drizzle-orm'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { databaseUrl, db } from '../db/client.js'
import { createTestLogger } from '../test/testLogger.js'
import { encodeLiveUpdate, LIVE_UPDATE_CHANNEL, type LiveUpdate } from './live-update-channel.js'
import {
  PgLiveUpdateListener,
  pgNotificationConnection,
  type NotificationConnection,
} from './live-update-listener.js'

const runDbTests = process.env.RUN_DB_TESTS === '1'

/** A connection driven by the test: it records its queries and emits what the test asks. */
class FakeConnection extends EventEmitter implements NotificationConnection {
  readonly queries: string[] = []
  connectError: Error | null = null
  /** What the next queries do, in order, instead of answering at once. */
  readonly queryResults: (() => Promise<unknown>)[] = []
  /** Called by each query, before it answers. */
  onQuery: (text: string) => void = () => {}
  ended = false

  connect(): Promise<unknown> {
    return this.connectError === null ? Promise.resolve() : Promise.reject(this.connectError)
  }

  query(text: string): Promise<unknown> {
    this.queries.push(text)
    this.onQuery(text)
    return this.queryResults.shift()?.() ?? Promise.resolve()
  }

  end(): Promise<void> {
    this.ended = true
    return Promise.resolve()
  }

  notify(channel: string, payload?: string): void {
    this.emit('notification', { channel, payload })
  }
}

/**
 * A listener over fake connections, with its handlers as mocks.
 *
 * @param connectErrors Errors of the first connections to open, in order.
 */
function createFakeListener(connectErrors: Error[] = [], probeMs?: number) {
  const connections: FakeConnection[] = []
  const onUpdate = vi.fn<(update: LiveUpdate) => void>()
  const onLost = vi.fn<() => void>()
  const logger = createTestLogger()
  const listener = new PgLiveUpdateListener({
    onUpdate,
    onLost,
    logger,
    probeMs,
    createConnection: () => {
      const connection = new FakeConnection()
      connection.connectError = connectErrors.shift() ?? null
      connections.push(connection)
      return connection
    },
  })
  return { listener, connections, onUpdate, onLost, logger }
}

describe('PgLiveUpdateListener', () => {
  it('connects on the first call only, shares the attempt, and listens to the channel', async () => {
    const { listener, connections } = createFakeListener()
    expect(connections).toHaveLength(0)

    await Promise.all([listener.ensureListening(), listener.ensureListening()])
    await listener.ensureListening()

    expect(connections).toHaveLength(1)
    expect(connections[0]?.queries).toEqual([`LISTEN ${LIVE_UPDATE_CHANNEL}`])
  })

  it('hands on the updates of its channel, and logs and drops a payload it cannot read', async () => {
    const { listener, connections, onUpdate, logger } = createFakeListener()
    await listener.ensureListening()
    const connection = connections[0]

    connection.notify(LIVE_UPDATE_CHANNEL, encodeLiveUpdate({ kind: 'journal', playerId: 'p1' }))
    connection.notify(LIVE_UPDATE_CHANNEL, encodeLiveUpdate({ kind: 'hub_prices', hubId: 'h1' }))
    connection.notify('another_channel', encodeLiveUpdate({ kind: 'journal', playerId: 'p2' }))
    connection.notify(LIVE_UPDATE_CHANNEL, '{"kind":"journal"}')
    connection.notify(LIVE_UPDATE_CHANNEL, 'not json')

    expect(onUpdate.mock.calls).toEqual([
      [{ kind: 'journal', playerId: 'p1' }],
      [{ kind: 'hub_prices', hubId: 'h1' }],
    ])
    expect(logger.warn).toHaveBeenCalledTimes(2)
    expect(logger.warn).toHaveBeenCalledWith(
      { payload: 'not json' },
      'live_update_notification_invalid',
    )
  })

  it('reports a lost connection once, and connects again on the next call', async () => {
    const { listener, connections, onLost, logger } = createFakeListener()
    await listener.ensureListening()
    const first = connections[0]

    first.emit('error', new Error('terminating connection due to administrator command'))
    first.emit('end')

    expect(onLost).toHaveBeenCalledTimes(1)
    expect(first.ended).toBe(true)
    expect(logger.warn).toHaveBeenCalledWith(
      { err: expect.any(Error) as Error },
      'live_update_listener_lost',
    )

    await listener.ensureListening()
    expect(connections).toHaveLength(2)
  })

  it('fails when it cannot connect, and tries again on the next call', async () => {
    const { listener, connections, onLost } = createFakeListener([new Error('connection refused')])

    await expect(listener.ensureListening()).rejects.toThrow('connection refused')
    expect(connections[0]?.ended).toBe(true)

    await expect(listener.ensureListening()).resolves.toBeUndefined()
    expect(connections).toHaveLength(2)
    expect(onLost).not.toHaveBeenCalled()
  })

  it('fails when the connection ends while it connects, and holds no dead connection', async () => {
    const connections: FakeConnection[] = []
    const onLost = vi.fn<() => void>()
    const listener = new PgLiveUpdateListener({
      onUpdate: () => {},
      onLost,
      logger: createTestLogger(),
      createConnection: () => {
        const connection = new FakeConnection()
        if (connections.length === 0) {
          // The server ends the first connection while it answers the LISTEN.
          connection.onQuery = () => connection.emit('end')
        }
        connections.push(connection)
        return connection
      },
    })

    await expect(listener.ensureListening()).rejects.toThrow('lost its connection')
    expect(connections[0]?.ended).toBe(true)
    expect(onLost).not.toHaveBeenCalled()

    await expect(listener.ensureListening()).resolves.toBeUndefined()
    expect(connections).toHaveLength(2)
  })

  describe('the probe of the connection', () => {
    const PROBE_MS = 1_000

    afterEach(() => {
      vi.useRealTimers()
    })

    it('probes the connection after every interval for as long as it answers', async () => {
      vi.useFakeTimers()
      const { listener, connections, onLost } = createFakeListener([], PROBE_MS)
      await listener.ensureListening()

      await vi.advanceTimersByTimeAsync(PROBE_MS - 1)
      expect(connections[0]?.queries).toEqual([`LISTEN ${LIVE_UPDATE_CHANNEL}`])
      await vi.advanceTimersByTimeAsync(1)
      await vi.advanceTimersByTimeAsync(PROBE_MS)

      expect(connections[0]?.queries).toEqual([
        `LISTEN ${LIVE_UPDATE_CHANNEL}`,
        'SELECT 1',
        'SELECT 1',
      ])
      expect(onLost).not.toHaveBeenCalled()
    })

    it('loses a connection whose probe fails, and connects again on the next call', async () => {
      vi.useFakeTimers()
      const { listener, connections, onLost, logger } = createFakeListener([], PROBE_MS)
      await listener.ensureListening()
      connections[0]?.queryResults.push(() => Promise.reject(new Error('read ECONNRESET')))

      await vi.advanceTimersByTimeAsync(PROBE_MS)

      expect(onLost).toHaveBeenCalledTimes(1)
      expect(connections[0]?.ended).toBe(true)
      expect(logger.warn).toHaveBeenCalledWith(
        { err: expect.objectContaining({ message: 'read ECONNRESET' }) as Error },
        'live_update_listener_lost',
      )
      // The lost connection is probed no more.
      await vi.advanceTimersByTimeAsync(PROBE_MS * 3)
      expect(connections[0]?.queries).toHaveLength(2)

      await listener.ensureListening()
      expect(connections).toHaveLength(2)
    })

    it('loses a connection that does not answer its probe in time', async () => {
      vi.useFakeTimers()
      const { listener, connections, onLost } = createFakeListener([], PROBE_MS)
      await listener.ensureListening()
      // A connection that died without a word: the probe never answers.
      connections[0]?.queryResults.push(() => new Promise(() => {}))

      await vi.advanceTimersByTimeAsync(PROBE_MS * 2 - 1)
      expect(onLost).not.toHaveBeenCalled()
      await vi.advanceTimersByTimeAsync(1)

      expect(onLost).toHaveBeenCalledTimes(1)
      expect(connections[0]?.ended).toBe(true)
    })

    it('stops probing when it closes', async () => {
      vi.useFakeTimers()
      const { listener, connections } = createFakeListener([], PROBE_MS)
      await listener.ensureListening()

      await listener.close()
      await vi.advanceTimersByTimeAsync(PROBE_MS * 3)

      expect(connections[0]?.queries).toEqual([`LISTEN ${LIVE_UPDATE_CHANNEL}`])
    })
  })

  it('closes its connection without reporting it lost, and refuses to listen afterwards', async () => {
    const { listener, connections, onLost } = createFakeListener()
    await listener.ensureListening()

    await listener.close()
    connections[0].emit('end')

    expect(connections[0]?.ended).toBe(true)
    expect(onLost).not.toHaveBeenCalled()
    await expect(listener.ensureListening()).rejects.toThrow('closed')
  })

  describe.runIf(runDbTests)('on PostgreSQL', () => {
    let listener: PgLiveUpdateListener | null = null

    afterEach(async () => {
      await listener?.close()
      listener = null
    })

    it('receives the notifications of committed transactions only, and reports a terminated backend', async () => {
      const updates: LiveUpdate[] = []
      const onLost = vi.fn()
      listener = new PgLiveUpdateListener({
        onUpdate: (update) => updates.push(update),
        onLost,
        logger: createTestLogger(),
        createConnection: pgNotificationConnection(databaseUrl),
      })
      await listener.ensureListening()

      const notify = (update: LiveUpdate) =>
        sql`select pg_notify(${LIVE_UPDATE_CHANNEL}, ${encodeLiveUpdate(update)})`
      await db
        .transaction(async (tx) => {
          await tx.execute(notify({ kind: 'journal', playerId: 'rolled-back' }))
          throw new Error('roll back')
        })
        .catch(() => {})
      await db.transaction(async (tx) => {
        await tx.execute(notify({ kind: 'hub_prices', hubId: 'vesta_yard' }))
        await tx.execute(notify({ kind: 'hub_prices', hubId: 'vesta_yard' }))
        await tx.execute(notify({ kind: 'journal', playerId: 'committed' }))
      })

      await vi.waitFor(() => expect(updates).toHaveLength(2))
      expect(updates).toEqual([
        { kind: 'hub_prices', hubId: 'vesta_yard' },
        { kind: 'journal', playerId: 'committed' },
      ])

      await db.execute(sql`
        select pg_terminate_backend(pid) from pg_stat_activity
        where datname = current_database() and query = ${`LISTEN ${LIVE_UPDATE_CHANNEL}`}
      `)
      await vi.waitFor(() => expect(onLost).toHaveBeenCalledTimes(1))

      await listener.ensureListening()
      await db.execute(notify({ kind: 'journal', playerId: 'after-reconnect' }))
      await vi.waitFor(() =>
        expect(updates.at(-1)).toEqual({ kind: 'journal', playerId: 'after-reconnect' }),
      )
    })
  })
})
