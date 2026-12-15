import { EventEmitter } from 'node:events'
import { Pool, type PoolClient } from 'pg'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { env } from '../config.js'
import { activeDatabaseUrl } from '../env-schema.js'
import { createTestLogger } from '../test/testLogger.js'
import { handlePoolErrors, pool as sharedPool } from './client.js'

describe('handlePoolErrors', () => {
  it('logs and counts an idle connection error instead of letting it end the process', () => {
    const pool = new EventEmitter()
    const logger = createTestLogger()
    const onError = vi.fn()
    handlePoolErrors(pool, logger, onError)
    const error = new Error('terminating connection due to administrator command')

    // Without a listener, EventEmitter throws on `error`, which would end the process.
    expect(() => pool.emit('error', error, {})).not.toThrow()

    expect(logger.error).toHaveBeenCalledWith({ err: error }, 'database_pool_client_error')
    expect(onError).toHaveBeenCalledTimes(1)
  })

  it('gives every new connection an error listener, for the time it is checked out', () => {
    const pool = new EventEmitter()
    const logger = createTestLogger()
    handlePoolErrors(pool, logger)
    const client = new EventEmitter()
    pool.emit('connect', client)

    expect(() =>
      client.emit('error', new Error('Connection terminated unexpectedly')),
    ).not.toThrow()
    // The query that was running reports it; the pool-level line is for idle connections only.
    expect(logger.error).not.toHaveBeenCalled()
  })

  describe.runIf(process.env.RUN_DB_TESTS === '1')('against PostgreSQL', () => {
    const pools: Pool[] = []

    afterEach(async () => {
      await Promise.all(pools.splice(0).map((pool) => pool.end()))
    })

    /** A pool of its own on the test database, so the shared pool's connections stay intact. */
    function watchedPool() {
      const pool = new Pool({ connectionString: activeDatabaseUrl(env), max: 2 })
      pools.push(pool)
      const logger = createTestLogger()
      const onError = vi.fn()
      handlePoolErrors(pool, logger, onError)
      return { pool, logger, onError }
    }

    /** Ends a connection from the server side, as a PostgreSQL restart does. */
    async function terminateBackend(client: PoolClient | number) {
      const pid =
        typeof client === 'number'
          ? client
          : (await client.query<{ pid: number }>('select pg_backend_pid() as pid')).rows[0]?.pid
      await sharedPool.query('select pg_terminate_backend($1)', [pid])
    }

    async function waitFor(condition: () => boolean) {
      for (let tries = 0; tries < 100 && !condition(); tries += 1) {
        await new Promise((resolve) => setTimeout(resolve, 20))
      }
      expect(condition()).toBe(true)
    }

    it('survives an idle connection ended by the server, and serves the next query', async () => {
      const { pool, logger, onError } = watchedPool()
      const client = await pool.connect()
      const pid = (await client.query<{ pid: number }>('select pg_backend_pid() as pid')).rows[0]
        ?.pid
      client.release()
      expect(pool.idleCount).toBe(1)

      await terminateBackend(pid ?? 0)
      await waitFor(() => onError.mock.calls.length === 1)

      expect(logger.error).toHaveBeenCalledWith(
        { err: expect.any(Error) as Error },
        'database_pool_client_error',
      )
      expect(pool.totalCount).toBe(0)
      const { rows } = await pool.query<{ answer: number }>('select 1 as answer')
      expect(rows).toEqual([{ answer: 1 }])
    })

    it('survives a checked-out connection ended by the server, which the caller sees', async () => {
      const { pool, onError } = watchedPool()
      const client = await pool.connect()
      let ended = false
      client.once('end', () => {
        ended = true
      })
      await client.query('begin')

      // The connection ends while the client is checked out and between two queries, as when
      // PostgreSQL restarts during a transaction: `pg` emits `error` on the client.
      await terminateBackend(client)
      await waitFor(() => ended)
      await expect(client.query('select 1')).rejects.toThrow(/not queryable/)
      client.release()

      // Not an idle connection error, and the pool drops the broken client on release.
      expect(onError).not.toHaveBeenCalled()
      expect(pool.totalCount).toBe(0)
      const { rows } = await pool.query<{ answer: number }>('select 1 as answer')
      expect(rows).toEqual([{ answer: 1 }])
    })
  })
})
