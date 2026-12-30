import type { ActiveMiningOperationRow, BuildingRow } from '../../types/app'

/** The part of a station snapshot whose changes show on the scene. */
export type StationView = {
  buildings: readonly BuildingRow[]
  miningOperations: readonly Pick<ActiveMiningOperationRow, 'id' | 'status'>[]
}

export type StationChanges = {
  /** A construction or an upgrade of these started. */
  ordered: BuildingRow[]
  /** These have reached their level. */
  finished: BuildingRow[]
  /** The factories of these delivered. */
  produced: BuildingRow[]
  hasRigReturned: boolean
}

/** What finished longer ago is old news: the computer was asleep, or the tab was frozen. */
const NEWS_MS = 60_000

function isNews(finishAt: string | null | undefined, nowMs: number): boolean {
  return finishAt == null || nowMs - Date.parse(finishAt) < NEWS_MS
}

export function stationChanges(
  previous: StationView,
  next: StationView,
  nowMs = Date.now(),
): StationChanges {
  const before = new Map(previous.buildings.map((building) => [building.id, building]))
  const operationIds = new Set(next.miningOperations.map(({ id }) => id))
  return {
    ordered: next.buildings.filter(
      ({ id, status }) => status !== 'idle' && (before.get(id)?.status ?? 'idle') === 'idle',
    ),
    finished: next.buildings.filter(
      ({ id, level }) =>
        level > (before.get(id)?.level ?? 0) && isNews(before.get(id)?.upgradeFinishAt, nowMs),
    ),
    produced: next.buildings.filter(({ id, factoryJob }) =>
      hasDelivered(before.get(id), factoryJob),
    ),
    hasRigReturned: previous.miningOperations.some(
      ({ id, status }) => status === 'returning' && !operationIds.has(id),
    ),
  }
}

function hasDelivered(before: BuildingRow | undefined, job: BuildingRow['factoryJob']): boolean {
  const jobBefore = before?.factoryJob ?? null
  return (
    job !== null &&
    jobBefore !== null &&
    job.blueprintId === jobBefore.blueprintId &&
    job.cyclesCompleted > jobBefore.cyclesCompleted
  )
}
