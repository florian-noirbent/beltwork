import { sql } from 'drizzle-orm'
import type { PoolClient } from 'pg'
import { db, pool, type Tx } from '../db/client.js'
import { lockAsteroidRow, withCyclerLock, withHubLock, withStationLock } from '../db/row-locks.js'

/** How long `waitUntilBlockedBy` polls before it gives up, below the 5-second test timeout. */
const BLOCKED_BACKEND_TIMEOUT_MS = 3_000
const BLOCKED_BACKEND_POLL_MS = 5

/** A promise with its `resolve` and `reject` exposed, to pause and release work in a test. */
export type Deferred<T> = {
  promise: Promise<T>
  resolve: (value: T) => void
  reject: (reason: unknown) => void
}

/**
 * Creates a `Deferred`.
 *
 * @returns A pending promise and the functions that settle it.
 */
export function createDeferred<T = void>(): Deferred<T> {
  let resolve!: (value: T) => void
  let reject!: (reason: unknown) => void
  const promise = new Promise<T>((onResolve, onReject) => {
    resolve = onResolve
    reject = onReject
  })
  return { promise, resolve, reject }
}

/** A transaction that holds locks until the test ends it. */
export type HeldLock = {
  /** Backend process id of its connection, as other backends see it in `pg_blocking_pids`. */
  pid: number
  /** Commits the transaction, which releases its locks. */
  commit: () => Promise<void>
}

/** A held transaction on a raw connection, which runs any statement the test gives it. */
export type HeldTransaction = HeldLock & {
  /** Runs one statement inside the held transaction. */
  query: (text: string, values?: unknown[]) => Promise<void>
}

/**
 * Reads the backend process id of the connection that runs a Drizzle transaction.
 *
 * @param tx Transaction.
 * @returns The process id.
 */
export async function backendPid(tx: Tx): Promise<number> {
  const result = await tx.execute(sql`select pg_backend_pid() as pid`)
  const pid = Number(result.rows[0]?.pid)
  if (!Number.isInteger(pid)) {
    throw new Error('pg_backend_pid returned no row')
  }
  return pid
}

/**
 * Opens a transaction on a raw connection of its own, so a test can take locks with any
 * statement while it starts other work, then release them on purpose. The caller must call
 * `commit`.
 *
 * @returns The open transaction.
 */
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

/**
 * Opens a transaction that takes one row lock with `lock` and keeps it, standing in for a command,
 * a handler or a bootstrap run that is still going.
 *
 * @param lock Takes the lock in the transaction; returns `false` when the row does not exist.
 * @param label Names the row in the error when it does not exist.
 * @returns The held lock.
 */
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

/**
 * Opens a transaction that takes the station lock with `withStationLock` and keeps it, standing in
 * for a command or a handler that is still running.
 *
 * @param stationId Station to lock.
 * @returns The held lock.
 */
export function holdStationLock(stationId: string): Promise<HeldLock> {
  return holdRowLock((tx) => withStationLock(tx, stationId), `station ${stationId}`)
}

/**
 * Opens a transaction that takes an asteroid's row lock with `lockAsteroidRow` and keeps it,
 * standing in for a mining launch or recall that is still running.
 *
 * @param asteroidId Asteroid to lock.
 * @returns The held lock.
 */
export function holdAsteroidLock(asteroidId: string): Promise<HeldLock> {
  return holdRowLock((tx) => lockAsteroidRow(tx, asteroidId), `asteroid ${asteroidId}`)
}

/**
 * Opens a transaction that takes the hub lock with `withHubLock` and keeps it, standing in for a
 * trade commit or a bootstrap run that is still going.
 *
 * @param hubId Hub to lock.
 * @returns The held lock.
 */
export function holdHubLock(hubId: string): Promise<HeldLock> {
  return holdRowLock((tx) => withHubLock(tx, hubId), `hub ${hubId}`)
}

/**
 * Opens a transaction that takes the cycler lock of a contract week with `withCyclerLock` and keeps
 * it, standing in for a delivery commit or a week creation that is still going.
 *
 * @param contractWeekId Week to lock.
 * @returns The held lock.
 */
export function holdCyclerLock(contractWeekId: string): Promise<HeldLock> {
  return holdRowLock((tx) => withCyclerLock(tx, contractWeekId), `contract week ${contractWeekId}`)
}

/**
 * Waits until at least `minimum` other backends wait for a lock held by `blockerPid`, directly or
 * queued behind another waiter (PostgreSQL queues a second waiter for a row lock behind the
 * first). It reads PostgreSQL's own lock wait graph (`pg_blocking_pids`), so it proves that the
 * work started by the test is waiting, instead of guessing with a fixed delay.
 *
 * @param blockerPid Backend that holds the lock.
 * @param minimum Number of waiting backends to wait for. Defaults to 1.
 * @returns Process ids of the waiting backends, direct waiters first.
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
 * Waits until `waiting` backends wait for a held lock (`waitUntilBlockedBy`), then releases it. It
 * also releases it when they never wait, so that a failing test does not leave the lock to block
 * the tests after it.
 *
 * @param held The held lock.
 * @param waiting Number of waiting backends to wait for.
 * @throws Error when fewer backends waited in time; the lock is released all the same.
 */
export async function releaseOnceBlocked(held: HeldLock, waiting: number): Promise<void> {
  try {
    await waitUntilBlockedBy(held.pid, waiting)
  } finally {
    await held.commit()
  }
}
