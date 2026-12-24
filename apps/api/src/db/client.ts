import { drizzle } from 'drizzle-orm/node-postgres'
import { Pool, type PoolClient } from 'pg'
import { env } from '../config.js'
import { activeDatabaseUrl } from '../env-schema.js'
import type { AppLogger } from '../types/api.js'

/** The URL of the database of this process: `DATABASE_URL`, or `DATABASE_URL_TEST` in test. */
export const databaseUrl = activeDatabaseUrl(env)

if (env.NODE_ENV === 'test' && databaseUrl === env.DATABASE_URL) {
  throw new Error('DATABASE_URL_TEST must differ from DATABASE_URL when NODE_ENV is test')
}

/**
 * Shared PostgreSQL connection pool of the API, the worker and the bots. A timeout fails the query
 * like any database error. The scripts open a pool without timeouts (`scripts/run-script.ts`).
 */
export const pool = new Pool({
  connectionString: databaseUrl,
  statement_timeout: env.DB_STATEMENT_TIMEOUT_MS,
  lock_timeout: env.DB_LOCK_TIMEOUT_MS,
  idle_in_transaction_session_timeout: env.DB_IDLE_IN_TRANSACTION_TIMEOUT_MS,
  connectionTimeoutMillis: env.DB_CONNECTION_TIMEOUT_MS,
})

/**
 * Drizzle ORM client bound to the shared PostgreSQL pool.
 */
export const db = drizzle({ client: pool })

/**
 * Type of the shared Drizzle client.
 */
export type Database = typeof db

/**
 * Transaction handle that `db.transaction` passes to its callback. Functions that must run inside
 * a caller's transaction take this type.
 */
export type Tx = Parameters<Parameters<Database['transaction']>[0]>[0]

/** What `handlePoolErrors` needs from a pool, so tests can pass a stand-in. */
export type PoolErrorSource = {
  on(event: 'error', listener: (error: Error, client: PoolClient) => void): unknown
  on(event: 'connect', listener: (client: PoolClient) => void): unknown
}

/**
 * Keeps a lost database connection from crashing the process, and logs it. Call it once per
 * pool, at process start (the API and the worker do).
 *
 * A connection can fail outside a query: PostgreSQL restarts, a failover happens, or an
 * administrator terminates the backend. `pg` then emits `error`, and an `error` event that no
 * one listens to ends a Node process. Two listeners cover the two cases:
 *
 * - An idle connection in the pool: the pool removes it, then emits `error` on itself. This
 *   function logs it (`database_pool_client_error`) and calls `onError`. The next query opens a
 *   new connection, so the pool recovers once PostgreSQL is back.
 * - A connection checked out by a transaction: `pg` rejects the query in progress, if any, and
 *   then emits `error` on the client, which the pool does not listen to while the client is out.
 *   A listener added to every new connection ignores it: the caller sees the failure through
 *   that query, or through its next one, which `pg` refuses on a broken connection. The pool
 *   discards the client when it is released, since it can no longer run queries.
 *
 * @param pool Pool to watch.
 * @param logger Logger of the process.
 * @param onError Called for each idle connection error, to count it in the metrics.
 */
export function handlePoolErrors(
  pool: PoolErrorSource,
  logger: AppLogger,
  onError: () => void = () => {},
): void {
  pool.on('error', (error) => {
    logger.error({ err: error }, 'database_pool_client_error')
    onError()
  })
  pool.on('connect', (client) => {
    client.on('error', () => {
      // The caller sees the failure through its query; see above.
    })
  })
}
