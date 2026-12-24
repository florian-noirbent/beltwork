/** One row per player and key. */
export type IdempotencyKeyRecord = {
  readonly playerId: string
  readonly key: string
  /** `"<METHOD> <path pattern>"` */
  readonly route: string
  /** Of the request the key was first used with. */
  readonly requestHash: string
  readonly response: unknown
  /** The `effectiveAt` of the command. */
  readonly createdAt: number
}

export type StoredIdempotentResponse = Pick<IdempotencyKeyRecord, 'requestHash' | 'response'>

/**
 * The responses of idempotent commands. `find` and `save` are called only under the player's
 * station lock. `deleteCreatedBefore` is not: it deletes only rows that no command writes any more.
 */
export interface IdempotencyKeys<TTx> {
  find(tx: TTx, playerId: string, key: string): Promise<StoredIdempotentResponse | null>

  save(tx: TTx, record: IdempotencyKeyRecord): Promise<void>

  deleteCreatedBefore(tx: TTx, before: number): Promise<number>
}
