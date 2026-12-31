import { sql, type SQL } from 'drizzle-orm'

/**
 * The advisory locks of the API, in one place so that no two features share a key. The first
 * integer sets them apart from other tools on the same database. Never reuse or renumber a key.
 */
const BELTWORK_ADVISORY_LOCK_NAMESPACE = 0x42_57_4b_00 // "BWK\0"

export const AdvisoryLockKey = {
  /**
   * Serializes `topUpAsteroidBelt`. The return of a hidden station takes it too, after its station
   * lock, so that nothing else takes the position it chooses.
   */
  asteroidBeltTopUp: 1,
  /**
   * Serializes the posts to the world chat, so message ids become visible in their order.
   */
  chatPost: 2,
  /**
   * Held by the one bots process that plays, for as long as its connection lives. The only
   * session-level lock here.
   */
  botsLeader: 3,
  /**
   * Serializes `captureAnalytics`, so that the hourly event and the deletion of a player never wait
   * for the rows of each other. Taken after a station lock, never before one.
   */
  analyticsCapture: 4,
} as const

export type AdvisoryLockKey = (typeof AdvisoryLockKey)[keyof typeof AdvisoryLockKey]

/** Waits until it is free. Released when the transaction ends. */
export function advisoryTransactionLock(key: AdvisoryLockKey): SQL {
  return sql`select pg_advisory_xact_lock(${BELTWORK_ADVISORY_LOCK_NAMESPACE}::int4, ${key}::int4)`
}

/** Does not wait. Held until the connection ends, so it needs one of its own, outside the pool. */
export function tryAdvisorySessionLock(key: AdvisoryLockKey): { text: string; values: number[] } {
  return {
    text: 'select pg_try_advisory_lock($1::int4, $2::int4) as taken',
    values: [BELTWORK_ADVISORY_LOCK_NAMESPACE, key],
  }
}
