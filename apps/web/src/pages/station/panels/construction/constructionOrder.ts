import type {
  BuildableBuildingRow,
  BuildingRow,
  ConstructionLevelRow,
  InventoryRow,
  ResourceAmountRow,
  StationSnapshot,
  UnmetPrerequisiteRow,
} from '../../../../types/app'

export type CostLine = ResourceAmountRow & {
  owned: number
  /** 0 when the station holds enough. */
  shortfall: number
}

/** In the order the API checks them (`docs/route.md`). */
export type ConstructionBlocker =
  | { kind: 'prerequisites_not_met'; prerequisites: UnmetPrerequisiteRow[] }
  | { kind: 'life_support_gate'; allowedLevel: number }
  | { kind: 'queue_busy'; runningJob: BuildingRow }
  | { kind: 'queue_full'; capacity: number }
  | { kind: 'missing_resources'; lines: CostLine[] }

export type ConstructionOrderAssessment = {
  costLines: CostLine[]
  blockers: ConstructionBlocker[]
  canOrder: boolean
  /** The order would wait behind the running job. */
  joinsQueue: boolean
}

export function toCostLines(cost: ResourceAmountRow[], inventory: InventoryRow[]): CostLine[] {
  const ownedByResource = new Map(inventory.map((item) => [item.resourceKey, item.amount]))
  return cost.map((line) => {
    const owned = ownedByResource.get(line.resourceKey) ?? 0
    return { ...line, owned, shortfall: Math.max(0, line.amount - owned) }
  })
}

/** The API runs one construction job at a time (ADR-0005), so any other has to wait. */
export function findRunningConstructionJob(buildings: BuildingRow[]): BuildingRow | undefined {
  return buildings.find((building) => building.status !== 'idle')
}

type ConstructionLine = {
  buildings: BuildingRow[]
  constructionQueue: StationSnapshot['constructionQueue']
}

/** Why no job may be ordered now, whatever it is, or whether it would wait. */
export function constructionLineState({ buildings, constructionQueue }: ConstructionLine): {
  blocker: Extract<ConstructionBlocker, { kind: 'queue_busy' | 'queue_full' }> | null
  joinsQueue: boolean
} {
  const { capacity, jobs } = constructionQueue
  const runningJob = findRunningConstructionJob(buildings)
  if (runningJob === undefined) {
    return { blocker: null, joinsQueue: false }
  }
  if (capacity === 0) {
    return { blocker: { kind: 'queue_busy', runningJob }, joinsQueue: false }
  }
  return jobs.length < capacity
    ? { blocker: null, joinsQueue: true }
    : { blocker: { kind: 'queue_full', capacity }, joinsQueue: false }
}

/**
 * The queue and the inventory come from the last snapshot, which may be behind the server, so the
 * API may still refuse an order this allows.
 */
export function assessConstructionOrder(
  level: ConstructionLevelRow & { lifeSupportGateLevel?: number | null },
  inventory: InventoryRow[],
  line: ConstructionLine,
): ConstructionOrderAssessment {
  const costLines = toCostLines(level.cost, inventory)
  const blockers: ConstructionBlocker[] = []

  if (level.unmetPrerequisites.length > 0) {
    blockers.push({ kind: 'prerequisites_not_met', prerequisites: level.unmetPrerequisites })
  }

  if (level.lifeSupportGateLevel !== undefined && level.lifeSupportGateLevel !== null) {
    blockers.push({ kind: 'life_support_gate', allowedLevel: level.lifeSupportGateLevel })
  }

  const { blocker, joinsQueue } = constructionLineState(line)
  if (blocker) {
    blockers.push(blocker)
  }

  const missingLines = costLines.filter((line) => line.shortfall > 0)
  if (missingLines.length > 0) {
    blockers.push({ kind: 'missing_resources', lines: missingLines })
  }

  return { costLines, blockers, canOrder: blockers.length === 0, joinsQueue }
}

/**
 * The building the player looks for comes first, and those whose prerequisites are not met last.
 * Each group keeps its order.
 */
export function sortBuildableBuildings(
  buildings: BuildableBuildingRow[],
  wantedType: string | null = null,
): BuildableBuildingRow[] {
  const place = ({ id, unmetPrerequisites }: BuildableBuildingRow) =>
    id === wantedType ? 0 : unmetPrerequisites.length === 0 ? 1 : 2
  return [...buildings].sort((a, b) => place(a) - place(b))
}

type ConstructionJobProgress = {
  /** From 0 to 1. */
  progress: number
  /** 0 once the finish is past. */
  remainingMs: number
}

export function constructionJobProgress(
  building: Pick<BuildingRow, 'status' | 'upgradeStartedAt' | 'upgradeFinishAt'>,
  nowMs: number,
): ConstructionJobProgress | null {
  if (building.status === 'idle' || !building.upgradeStartedAt || !building.upgradeFinishAt) {
    return null
  }

  const startedAtMs = Date.parse(building.upgradeStartedAt)
  const finishAtMs = Date.parse(building.upgradeFinishAt)
  const durationMs = finishAtMs - startedAtMs
  if (!Number.isFinite(durationMs) || durationMs <= 0) {
    return null
  }

  return {
    progress: Math.max(0, Math.min(1, (nowMs - startedAtMs) / durationMs)),
    remainingMs: Math.max(0, finishAtMs - nowMs),
  }
}

/** Its two largest units: `45s`, `3m 05s`, `1h 02m` or `2d 04h`. */
export function formatConstructionDuration(totalSeconds: number): string {
  const seconds = Math.max(0, Math.ceil(totalSeconds))
  const days = Math.floor(seconds / 86_400)
  const hours = Math.floor((seconds % 86_400) / 3_600)
  const minutes = Math.floor((seconds % 3_600) / 60)
  const rest = seconds % 60
  const pad = (value: number) => value.toString().padStart(2, '0')

  if (days > 0) {
    return `${days}d ${pad(hours)}h`
  }
  if (hours > 0) {
    return `${hours}h ${pad(minutes)}m`
  }
  if (minutes > 0) {
    return `${minutes}m ${pad(rest)}s`
  }
  return `${rest}s`
}

const buildingStatusLabels: Record<BuildingRow['status'], string> = {
  constructing: 'Under construction',
  idle: 'Idle',
  upgrading: 'Upgrading',
}

export function buildingStatusLabel(status: BuildingRow['status']): string {
  return buildingStatusLabels[status]
}
