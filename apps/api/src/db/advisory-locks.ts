import { sql, type SQL } from 'drizzle-orm'

/**
 * Keys of the PostgreSQL advisory locks that the API takes, in one place so two features never
 * share a key by accident.
 *
 * Locks use the two-integer form of the advisory lock functions: the first integer is
 * `BELTWORK_ADVISORY_LOCK_NAMESPACE`, which sets Beltwork's locks apart from those of any other
 * tool on the same database, and the second names the lock (`AdvisoryLockKey`). Add a new key
 * with the next unused number; never reuse or renumber one.
 */
export const BELTWORK_ADVISORY_LOCK_NAMESPACE = 0x42_57_4b_00 // "BWK\0"

/** Second integer of each advisory lock. */
export const AdvisoryLockKey = {
  /**
   * Serializes `topUpAsteroidBelt`, so two overlapping runs cannot overfill the belt. The return of
   * a hidden station (`returnHiddenStation`) takes it too, after its station lock, so that neither
   * a top-up nor another return takes the position it chooses.
   */
  asteroidBeltTopUp: 1,
  /**
   * Serializes the posts to the world chat, so message ids become visible in their order (a reader
   * of the messages after an id misses none) and two posts of a player cannot both take the last
   * place of their pace limit.
   */
  chatPost: 2,
  /**
   * Held by the one bots process that plays (`bots/leader-lock.ts`), for as long as its connection
   * lives. It is the only session-level lock of the list.
   */
  botsLeader: 3,
} as const

export type AdvisoryLockKey = (typeof AdvisoryLockKey)[keyof typeof AdvisoryLockKey]

/**
 * Statement that takes a transaction-level advisory lock, waiting until it is free. PostgreSQL
 * releases it when the transaction commits or rolls back.
 *
 * @param key Lock to take.
 * @returns The `select pg_advisory_xact_lock(namespace, key)` statement, to run inside a
 *   transaction.
 */
export function advisoryTransactionLock(key: AdvisoryLockKey): SQL {
  return sql`select pg_advisory_xact_lock(${BELTWORK_ADVISORY_LOCK_NAMESPACE}::int4, ${key}::int4)`
}

/**
 * Statement that tries to take a session-level advisory lock, without waiting. PostgreSQL holds it
 * until the connection ends, so it needs a connection of its own, outside the pool.
 *
 * @param key Lock to take.
 * @returns The text and the values of a `pg` query, whose one row says whether it was `taken`.
 */
export function tryAdvisorySessionLock(key: AdvisoryLockKey): { text: string; values: number[] } {
  return {
    text: 'select pg_try_advisory_lock($1::int4, $2::int4) as taken',
    values: [BELTWORK_ADVISORY_LOCK_NAMESPACE, key],
  }
}
