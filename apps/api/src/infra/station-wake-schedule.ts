import { and, eq, sql } from 'drizzle-orm'
import {
  STATION_WAKE_EVENT_TYPE,
  stationWakeIdempotencyKey,
  type StationWakeSchedule,
} from '../application/ports/station-wake-schedule.js'
import type { Tx } from '../db/client.js'
import { domainEvents } from '../db/schema.js'
import { stationEventScope } from '../services/domain-events/event-scope.js'

/**
 * `StationWakeSchedule` over `domain_events` (ADR-0003, section 3). The wake row of a station is
 * the row whose `idempotency_key` is `station.wake.v1:<stationId>`, and the unique index
 * `domain_events_idempotency_key_unique_idx` keeps it to one. No other index is needed.
 *
 * `schedule` with an instant is one statement, `INSERT ... ON CONFLICT (idempotency_key) DO
 * UPDATE`: the update sets `due_at` and puts `processed_at`, `attempts`, `last_error`,
 * `next_attempt_at` and `failed_at` back to their defaults. Its `WHERE` skips the update when the
 * row already has exactly those values, so a settle that does not move the wake writes nothing.
 * PostgreSQL still locks the row in that case, which is the second lock of the order of ADR-0003,
 * section 5, after the station lock that the caller holds. `schedule` with `null` deletes the row.
 * The payload is an empty object: the handler needs nothing but the station and the due time.
 */
export class DrizzleStationWakeSchedule implements StationWakeSchedule<Tx> {
  async schedule(tx: Tx, stationId: string, dueAt: number | null): Promise<void> {
    const idempotencyKey = stationWakeIdempotencyKey(stationId)
    if (dueAt === null) {
      await tx
        .delete(domainEvents)
        .where(
          and(
            eq(domainEvents.idempotencyKey, idempotencyKey),
            eq(domainEvents.stationId, stationId),
          ),
        )
      return
    }

    const due = new Date(dueAt)
    await tx
      .insert(domainEvents)
      .values({
        ...stationEventScope(stationId),
        eventType: STATION_WAKE_EVENT_TYPE,
        payloadJson: {},
        idempotencyKey,
        dueAt: due,
      })
      .onConflictDoUpdate({
        target: domainEvents.idempotencyKey,
        set: {
          dueAt: due,
          processedAt: null,
          attempts: 0,
          lastError: null,
          nextAttemptAt: null,
          failedAt: null,
        },
        setWhere: sql`${domainEvents.dueAt} is distinct from excluded.due_at
          or ${domainEvents.processedAt} is not null
          or ${domainEvents.attempts} <> 0
          or ${domainEvents.lastError} is not null
          or ${domainEvents.nextAttemptAt} is not null
          or ${domainEvents.failedAt} is not null`,
      })
  }
}
