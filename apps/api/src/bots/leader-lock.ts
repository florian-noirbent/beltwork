import { Client } from 'pg'
import { AdvisoryLockKey, tryAdvisorySessionLock } from '../db/advisory-locks.js'

/** Time between two probes of the connection that holds the lock, and the most one may take. */
const PROBE_INTERVAL_MS = 15_000

/** The lead of the bots: held until `release`, or until the connection is lost. */
export type LeaderLease = {
  /** Aborts when the lock is lost: another process may hold it from then on. */
  readonly lost: AbortSignal
  /** Gives the lock up. */
  release(): Promise<void>
}

/**
 * Tries to become the one process that plays the bots, with a session-level advisory lock on a
 * connection of its own. PostgreSQL frees the lock when that connection ends, so a crashed leader
 * is replaced without a timeout. The connection is probed, so that a leader cut off from the
 * database learns that it may no longer be one.
 *
 * @param connectionString Database of the process.
 * @returns The lease, or `null` when another process leads.
 * @throws The error of the connection.
 */
export async function tryToLead(connectionString: string): Promise<LeaderLease | null> {
  const lost = new AbortController()
  const lose = () => lost.abort()
  const client = new Client({ connectionString, query_timeout: PROBE_INTERVAL_MS })
  client.on('error', lose)
  client.on('end', lose)

  try {
    await client.connect()
    const { rows } = await client.query<{ taken: boolean }>(
      tryAdvisorySessionLock(AdvisoryLockKey.botsLeader),
    )
    if (rows[0]?.taken !== true) {
      await client.end()
      return null
    }
  } catch (error) {
    await client.end().catch(() => undefined)
    throw error
  }

  const probe = setInterval(() => {
    client.query('select 1').catch(lose)
  }, PROBE_INTERVAL_MS)
  lost.signal.addEventListener('abort', () => clearInterval(probe))

  return {
    lost: lost.signal,
    async release() {
      clearInterval(probe)
      await client.end().catch(() => undefined)
    },
  }
}
