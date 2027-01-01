/** The one wake event of a station (ADR-0003, section 3). */
export const STATION_WAKE_EVENT_TYPE = 'station.wake.v1'

/**
 * The unique index on the key covers rows in every state, so a station has at most one wake row.
 */
export function stationWakeIdempotencyKey(stationId: string): string {
  return `${STATION_WAKE_EVENT_TYPE}:${stationId}`
}

export interface StationWakeSchedule<TTx> {
  /**
   * Makes the wake row due at `dueAt`, or deletes it for `null`. A row that is moved becomes
   * pending again, also after it was parked for repeated failures. A row that is already pending at
   * `dueAt` is not written.
   */
  schedule(tx: TTx, stationId: string, dueAt: number | null): Promise<void>

  /**
   * Makes the wake row due at `dueAt` unless it is due before. For a change of a station that is not
   * settled, under its lock.
   */
  scheduleNoLaterThan(tx: TTx, stationId: string, dueAt: number): Promise<void>
}
