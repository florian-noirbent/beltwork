import { and, eq, lt } from 'drizzle-orm'
import type {
  IdempotencyKeyRecord,
  IdempotencyKeys,
  StoredIdempotentResponse,
} from '../application/ports/idempotency-keys.js'
import type { Tx } from '../db/client.js'
import { idempotencyKeys } from '../db/schema.js'

/**
 * `IdempotencyKeys` over `idempotency_keys`, whose primary key is the player and the key.
 *
 * `save` is a plain insert: under the station lock no other transaction writes a key of the
 * player, so it never meets a conflict. Were that rule broken, the primary key would refuse the
 * second row and its transaction would fail instead of storing a second response. The response is
 * stored in a `json` column, which keeps the text as written.
 */
export class DrizzleIdempotencyKeys implements IdempotencyKeys<Tx> {
  async find(tx: Tx, playerId: string, key: string): Promise<StoredIdempotentResponse | null> {
    const [row] = await tx
      .select({
        requestHash: idempotencyKeys.requestHash,
        response: idempotencyKeys.responseBody,
      })
      .from(idempotencyKeys)
      .where(and(eq(idempotencyKeys.playerId, playerId), eq(idempotencyKeys.key, key)))
      .limit(1)
    return row ?? null
  }

  async save(tx: Tx, record: IdempotencyKeyRecord): Promise<void> {
    await tx.insert(idempotencyKeys).values({
      playerId: record.playerId,
      key: record.key,
      route: record.route,
      requestHash: record.requestHash,
      responseBody: record.response,
      createdAt: new Date(record.createdAt),
    })
  }

  async deleteCreatedBefore(tx: Tx, before: number): Promise<number> {
    const result = await tx
      .delete(idempotencyKeys)
      .where(lt(idempotencyKeys.createdAt, new Date(before)))
    return result.rowCount ?? 0
  }
}
