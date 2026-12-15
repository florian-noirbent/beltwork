/** What an idempotent command stores when it commits, one row per player and key. */
export type IdempotencyKeyRecord = {
  readonly playerId: string
  /** The key the client sent. */
  readonly key: string
  /** The route of the command, as `"<METHOD> <path pattern>"`. */
  readonly route: string
  /** Fingerprint of the request the key was first used with. */
  readonly requestHash: string
  /** The response sent for the command, a JSON value. */
  readonly response: unknown
  /** `effectiveAt` of the command, in whole milliseconds since the Unix epoch. */
  readonly createdAt: number
}

/** What is stored for a key: the request it was used with and the response sent. */
export type StoredIdempotentResponse = Pick<IdempotencyKeyRecord, 'requestHash' | 'response'>

/**
 * Port through which application code reads and writes the responses of idempotent commands
 * (roadmap item `P1-10`). The Drizzle adapter is `infra/idempotency-keys.ts`.
 *
 * A player's keys are covered by the lock of the player's station (ADR-0003, section 4): `find`
 * and `save` are called only by a transaction that holds it, so two requests of one player never
 * read or write a key at the same time. `deleteCreatedBefore` is the one exception: it runs in the
 * world-scoped cleanup event, which holds no station lock, and deletes only rows that no command
 * writes any more.
 */
export interface IdempotencyKeys<TTx> {
  /**
   * Reads what is stored for a key of a player.
   *
   * @param tx Transaction of the caller, holding the player's station lock.
   * @param playerId Player who sent the key.
   * @param key The key.
   * @returns The stored request fingerprint and response, or `null` when the key is unused.
   */
  find(tx: TTx, playerId: string, key: string): Promise<StoredIdempotentResponse | null>

  /**
   * Stores the response of a command run with a key that `find` reported unused in the same
   * transaction.
   *
   * @param tx Transaction of the command, holding the player's station lock.
   * @param record The key, its request and the response.
   */
  save(tx: TTx, record: IdempotencyKeyRecord): Promise<void>

  /**
   * Deletes the keys created before an instant, of every player.
   *
   * @param tx Transaction of the caller, which holds no station lock.
   * @param before Instant in whole milliseconds since the Unix epoch; rows created at it are kept.
   * @returns The number of rows deleted.
   */
  deleteCreatedBefore(tx: TTx, before: number): Promise<number>
}
