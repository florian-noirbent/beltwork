import { sql } from 'drizzle-orm'
import type { PoolClient } from 'pg'
import { db, pool, type Tx } from '../db/client.js'
import { lockAsteroidRow, withCyclerLock, withHubLock, withStationLock } from '../db/row-locks.js'

/** Below the 5-second test timeout. */
const BLOCKED_BACKEND_TIMEOUT_MS = 3_000
const BLOCKED_BACKEND_POLL_MS = 5

/** To pause and release work in a test. */
type Deferred<T> = {
  promise: Promise<T>
  resolve: (value: T) => void
  reject: (reason: unknown) => void
}

export function createDeferred<T = void>(): Deferred<T> {
  let resolve!: (value: T) => void
  let reject!: (reason: unknown) => void
  const promise = new Promise<T>((onResolve, onReject) => {
    resolve = onResolve
    reject = onReject
  })
  return { promise, resolve, reject }
}

type HeldLock = {
  /** As other backends see it in `pg_blocking_pids`. */
  pid: number
  commit: () => Promise<void>
}

/** On a raw connection, for any statement the test gives it. */
type HeldTransaction = HeldLock & {
  query: (text: string, values?: unknown[]) => Promise<void>
}

export async function backendPid(tx: Tx): Promise<number> {
  const result = await tx.execute(sql`select pg_backend_pid() as pid`)
  const pid = Number(result.rows[0]?.pid)
  if (!Number.isInteger(pid)) {
    throw new Error('pg_backend_pid returned no row')
  }
  return pid
}

/** On a raw connection of its own. The caller must call `commit`. */
export async function beginHeldTransaction(): Promise<HeldTransaction> {
  const client: PoolClient = await pool.connect()
  try {
    await client.query('begin')
    const pidResult = await client.query<{ pid: number }>('select pg_backend_pid() as pid')
    const pid = pidResult.rows[0]?.pid
    if (pid === undefined) {
      throw new Error('pg_backend_pid returned no row')
    }

    return {
      pid,
      async query(text, values) {
        await client.query(text, values)
      },
      async commit() {
        try {
          await client.query('commit')
        } finally {
          client.release()
        }
      },
    }
  } catch (error) {
    client.release()
    throw error
  }
}

/** Stands in for a command, a handler or a bootstrap run that is still going. */
async function holdRowLock(lock: (tx: Tx) => Promise<boolean>, label: string): Promise<HeldLock> {
  const locked = createDeferred<number>()
  const release = createDeferred()
  const transaction = db.transaction(async (tx) => {
    if (!(await lock(tx))) {
      throw new Error(`${label} does not exist`)
    }
    locked.resolve(await backendPid(tx))
    await release.promise
  })
  transaction.catch((error: unknown) => {
    locked.reject(error)
  })

  const pid = await locked.promise
  return {
    pid,
    async commit() {
      release.resolve()
      await transaction
    },
  }
}

/** Stands in for a command or a handler that is still running. */
export function holdStationLock(stationId: string): Promise<HeldLock> {
  return holdRowLock((tx) => withStationLock(tx, stationId), `station ${stationId}`)
}

/** Stands in for a mining launch or recall that is still running. */
export function holdAsteroidLock(asteroidId: string): Promise<HeldLock> {
  return holdRowLock((tx) => lockAsteroidRow(tx, asteroidId), `asteroid ${asteroidId}`)
}

/** Stands in for a trade commit or a bootstrap run that is still going. */
export function holdHubLock(hubId: string): Promise<HeldLock> {
  return holdRowLock((tx) => withHubLock(tx, hubId), `hub ${hubId}`)
}

/** Stands in for a delivery commit or a week creation that is still going. */
export function holdCyclerLock(contractWeekId: string): Promise<HeldLock> {
  return holdRowLock((tx) => withCyclerLock(tx, contractWeekId), `contract week ${contractWeekId}`)
}

/**
 * Waits until at least `minimum` other backends wait for `blockerPid`, directly or queued behind
 * another waiter. It reads PostgreSQL's own lock wait graph, so it proves that the work is waiting,
 * instead of guessing with a fixed delay.
 */
export async function waitUntilBlockedBy(blockerPid: number, minimum = 1): Promise<number[]> {
  const deadline = performance.now() + BLOCKED_BACKEND_TIMEOUT_MS
  for (;;) {
    const result = await pool.query<{ pid: number }>(
      `with recursive waiters(pid, depth) as (
         select pid, 1 from pg_stat_activity where $1 = any(pg_blocking_pids(pid))
         union
         select activity.pid, waiters.depth + 1
         from pg_stat_activity activity
         join waiters on waiters.pid = any(pg_blocking_pids(activity.pid))
         where waiters.depth < 16
       )
       select pid from waiters group by pid order by min(depth), pid`,
      [blockerPid],
    )
    if (result.rows.length >= minimum) {
      return result.rows.map((row) => row.pid)
    }

    if (performance.now() > deadline) {
      throw new Error(`fewer than ${minimum} backends waited for backend ${blockerPid}`)
    }

    await new Promise<void>((resolve) => {
      setTimeout(resolve, BLOCKED_BACKEND_POLL_MS)
    })
  }
}

/**
 * It also releases the lock when they never wait, so that a failing test does not block the tests
 * after it.
 */
export async function releaseOnceBlocked(held: HeldLock, waiting: number): Promise<void> {
  try {
    await waitUntilBlockedBy(held.pid, waiting)
  } finally {
    await held.commit()
  }
}
