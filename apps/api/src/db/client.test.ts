import { describe, expect, it } from 'vitest'
import { env } from '../config.js'
import { pool } from './client.js'

describe.runIf(process.env.RUN_DB_TESTS === '1')('the shared pool', () => {
  it('gives its connections the timeouts of the environment', async () => {
    const { rows } = await pool.query<{ name: string; setting: string }>(
      `select name, setting from pg_settings
       where name in ('statement_timeout', 'lock_timeout', 'idle_in_transaction_session_timeout')
       order by name`,
    )

    expect(rows).toEqual([
      {
        name: 'idle_in_transaction_session_timeout',
        setting: String(env.DB_IDLE_IN_TRANSACTION_TIMEOUT_MS),
      },
      { name: 'lock_timeout', setting: String(env.DB_LOCK_TIMEOUT_MS) },
      { name: 'statement_timeout', setting: String(env.DB_STATEMENT_TIMEOUT_MS) },
    ])
    expect(pool.options.connectionTimeoutMillis).toBe(env.DB_CONNECTION_TIMEOUT_MS)
  })
})
