import { useEffect, useRef } from 'react'
import type { ActiveMiningOperationRow, BuildingRow, StationSnapshot } from '../types/app'

/**
 * Least time between the starts of two due-event reloads, and the delay of a retry after a failed
 * one. A snapshot may hold a next change that is past for this browser (the browser clock is ahead
 * of the server's); without this gap the reloads would then follow each other with no pause.
 */
const DUE_REFRESH_MIN_GAP_MS = 1_000

/**
 * How long to wait before reloading for a next change at `dueAtMs`: until that instant, and at
 * least until the minimum gap after the start of the last due-event reload (`null` if none ran).
 */
export function dueEventRefreshDelayMs(
  dueAtMs: number,
  nowMs: number,
  lastRefreshStartedAtMs: number | null,
): number {
  const untilGapEndsMs =
    lastRefreshStartedAtMs === null ? 0 : lastRefreshStartedAtMs + DUE_REFRESH_MIN_GAP_MS - nowMs
  return Math.max(0, dueAtMs - nowMs, untilGapEndsMs)
}

/**
 * Whether the change at `dueAtMs` can alter the map: a rig ends a phase, or a construction or an
 * upgrade finishes, since a scanner that reaches a new level changes the scan area. The client does
 * not know which building types scan, so any finish counts.
 */
export function dueEventReloadsMap(
  operations: readonly Pick<ActiveMiningOperationRow, 'phaseFinishAt'>[],
  buildings: readonly Pick<BuildingRow, 'status' | 'upgradeFinishAt'>[],
  dueAtMs: number,
): boolean {
  const endsBy = (finishAt: string | null) => finishAt !== null && Date.parse(finishAt) <= dueAtMs
  return (
    operations.some((operation) => endsBy(operation.phaseFinishAt)) ||
    buildings.some((building) => building.status !== 'idle' && endsBy(building.upgradeFinishAt))
  )
}

/**
 * Reloads the snapshots at the station's next change (`nextChangeAt`), then once per minimum gap
 * until a new station snapshot arrives and restarts the wait.
 */
export function useDueEventRefresh(
  station: StationSnapshot | null,
  refreshSnapshots: (options: { withMap: boolean }) => Promise<void>,
) {
  const lastRefreshStartedAtMsRef = useRef<number | null>(null)

  useEffect(() => {
    if (station === null || station.nextChangeAt === null) {
      return
    }
    const dueAtMs = Date.parse(station.nextChangeAt)
    if (!Number.isFinite(dueAtMs)) {
      return
    }

    const withMap = dueEventReloadsMap(station.activeMiningOperations, station.buildings, dueAtMs)
    let isCancelled = false
    let timer: ReturnType<typeof setTimeout>

    const scheduleRefresh = (delayMs: number) => {
      timer = setTimeout(async () => {
        lastRefreshStartedAtMsRef.current = Date.now()
        try {
          await refreshSnapshots({ withMap })
        } catch {
          // Tried again below.
        }
        if (!isCancelled) {
          scheduleRefresh(DUE_REFRESH_MIN_GAP_MS)
        }
      }, delayMs)
    }

    scheduleRefresh(dueEventRefreshDelayMs(dueAtMs, Date.now(), lastRefreshStartedAtMsRef.current))

    return () => {
      isCancelled = true
      clearTimeout(timer)
    }
  }, [refreshSnapshots, station])
}
