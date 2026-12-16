/**
 * Event type of the one wake event of a station (ADR-0003, section 3). Its handler settles the
 * station with no command, at the event's `due_at`.
 */
export const STATION_WAKE_EVENT_TYPE = 'station.wake.v1'

/**
 * Fixed idempotency key of a station's wake row. The unique index on
 * `domain_events.idempotency_key` covers rows in every state, so it is what keeps a station to one
 * wake row.
 *
 * @param stationId Station.
 * @returns `station.wake.v1:<stationId>`.
 */
export function stationWakeIdempotencyKey(stationId: string): string {
  return `${STATION_WAKE_EVENT_TYPE}:${stationId}`
}

/**
 * Port through which the settle sequence keeps the station's one wake event due at its next
 * change (step 5 of ADR-0003). The Drizzle adapter is `infra/station-wake-schedule.ts`.
 */
export interface StationWakeSchedule<TTx> {
  /**
   * Makes the station's wake row due at `dueAt`, or deletes it when `dueAt` is `null`.
   *
   * A row that exists is moved to `dueAt` and made pending again: its processing columns
   * (`processed_at`, `attempts`, `last_error`, `next_attempt_at`, `failed_at`) go back to their
   * initial values, so a wake that was parked after repeated failures runs again. A row that is
   * already pending at `dueAt` with no failure recorded is left as it is, without a write.
   *
   * @param tx Transaction of the caller, holding the station lock: the station's event rows are
   *   covered by it, so the write waits for nobody.
   * @param stationId Station.
   * @param dueAt The station's wake instant (`nextWakeAt` of the domain), in whole milliseconds
   *   since the Unix epoch, or `null` when the station will not change without a command.
   */
  schedule(tx: TTx, stationId: string, dueAt: number | null): Promise<void>
}
