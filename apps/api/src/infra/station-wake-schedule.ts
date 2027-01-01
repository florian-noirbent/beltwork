import { and, eq, gt, sql } from 'drizzle-orm'
import {
  STATION_WAKE_EVENT_TYPE,
  stationWakeIdempotencyKey,
  type StationWakeSchedule,
} from '../application/ports/station-wake-schedule.js'
import type { Tx } from '../db/client.js'
import { domainEvents } from '../db/schema.js'
import { stationEventScope } from '../services/domain-events/event-scope.js'

/**
 * The unique index on `idempotency_key` keeps one wake row per station. `schedule` skips the update
 * when the row already has the same values, so a settle that does not move the wake writes nothing.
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
          attempts: 0,
          lastError: null,
          nextAttemptAt: null,
          failedAt: null,
        },
        setWhere: sql`${domainEvents.dueAt} is distinct from excluded.due_at
          or ${domainEvents.attempts} <> 0
          or ${domainEvents.lastError} is not null
          or ${domainEvents.nextAttemptAt} is not null
          or ${domainEvents.failedAt} is not null`,
      })
  }

  async scheduleNoLaterThan(tx: Tx, stationId: string, dueAt: number): Promise<void> {
    const due = new Date(dueAt)
    await tx
      .insert(domainEvents)
      .values({
        ...stationEventScope(stationId),
        eventType: STATION_WAKE_EVENT_TYPE,
        payloadJson: {},
        idempotencyKey: stationWakeIdempotencyKey(stationId),
        dueAt: due,
      })
      .onConflictDoUpdate({
        target: domainEvents.idempotencyKey,
        set: { dueAt: due },
        setWhere: gt(domainEvents.dueAt, due),
      })
  }
}
