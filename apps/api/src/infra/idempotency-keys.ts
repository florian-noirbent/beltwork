import { and, eq, lt } from 'drizzle-orm'
import type {
  IdempotencyKeyRecord,
  IdempotencyKeys,
  StoredIdempotentResponse,
} from '../application/ports/idempotency-keys.js'
import type { Tx } from '../db/client.js'
import { idempotencyKeys } from '../db/schema.js'

/**
 * `save` never meets a conflict under the station lock. Were that rule broken, the primary key
 * would refuse the second row.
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
