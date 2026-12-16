import type {
  BuildingRow,
  ConstructionLevelRow,
  InventoryRow,
  ResourceAmountRow,
  UnmetPrerequisiteRow,
} from '../../../../types/app'

/**
 * One line of a construction cost next to what the station holds of that resource.
 */
export type CostLine = ResourceAmountRow & {
  /** Whole units the station holds, 0 when the inventory has no line for the resource. */
  owned: number
  /** Whole units missing to pay the line, 0 when the station holds enough. */
  shortfall: number
}

/**
 * Why a construction or an upgrade cannot be ordered now, in the order the API checks them
 * (`docs/route.md`): unmet prerequisites (`prerequisite_not_met`), the life support gate of a
 * factory's next level (`life_support_level_too_low`), a busy construction queue
 * (`construction_queue_full`) and missing resources (`insufficient_resources`).
 */
export type ConstructionBlocker =
  | { kind: 'prerequisites_not_met'; prerequisites: UnmetPrerequisiteRow[] }
  | { kind: 'life_support_gate'; allowedLevel: number }
  | { kind: 'queue_busy'; runningJob: BuildingRow }
  | { kind: 'missing_resources'; lines: CostLine[] }

/**
 * What the panels show for one construction level that may be ordered: its cost line by line and
 * every reason it may not be ordered now.
 */
export type ConstructionOrderAssessment = {
  costLines: CostLine[]
  blockers: ConstructionBlocker[]
  /** `true` when nothing blocks the order. */
  canOrder: boolean
}

/**
 * Puts each line of a cost next to what the station holds.
 *
 * @param cost The cost, in config order.
 * @param inventory The station's inventory of the last snapshot.
 * @returns One line per cost line, in the same order.
 */
export function toCostLines(cost: ResourceAmountRow[], inventory: InventoryRow[]): CostLine[] {
  const ownedByResource = new Map(inventory.map((item) => [item.resourceKey, item.amount]))
  return cost.map((line) => {
    const owned = ownedByResource.get(line.resourceKey) ?? 0
    return { ...line, owned, shortfall: Math.max(0, line.amount - owned) }
  })
}

/**
 * Finds the construction job the station runs: a building that is constructing or upgrading.
 *
 * The API runs one construction job at a time (`CONSTRUCTION_QUEUE_SLOTS` of `@beltwork/domain`,
 * decision D4 of ADR-0005), so while this returns a building no other construction or upgrade
 * can start. The API stays authoritative: an order sent anyway is refused with
 * `409 construction_queue_full`.
 *
 * @param buildings The station's buildings.
 * @returns The first building that is not idle, or `undefined` when the queue is free.
 */
export function findRunningConstructionJob(buildings: BuildingRow[]): BuildingRow | undefined {
  return buildings.find((building) => building.status !== 'idle')
}

/**
 * Says whether a construction level can be ordered with the station as the last snapshot shows
 * it, and why not.
 *
 * The prerequisites and the life support gate come from the snapshot, which the API computed. The
 * queue and the affordability are read from the snapshot's buildings and inventory, which may be
 * behind the server (the reactor burns water between snapshots), so the API may still refuse an
 * order this allows.
 *
 * @param level The level to order: a buildable entry or a building's next level, which may carry
 *   the level that life support allows a factory (`lifeSupportGateLevel`).
 * @param inventory The station's inventory.
 * @param buildings The station's buildings.
 * @returns The cost lines, the blockers in the API's order, and whether the order may be sent.
 */
export function assessConstructionOrder(
  level: ConstructionLevelRow & { lifeSupportGateLevel?: number | null },
  inventory: InventoryRow[],
  buildings: BuildingRow[],
): ConstructionOrderAssessment {
  const costLines = toCostLines(level.cost, inventory)
  const blockers: ConstructionBlocker[] = []

  if (level.unmetPrerequisites.length > 0) {
    blockers.push({ kind: 'prerequisites_not_met', prerequisites: level.unmetPrerequisites })
  }

  if (level.lifeSupportGateLevel !== undefined && level.lifeSupportGateLevel !== null) {
    blockers.push({ kind: 'life_support_gate', allowedLevel: level.lifeSupportGateLevel })
  }

  const runningJob = findRunningConstructionJob(buildings)
  if (runningJob) {
    blockers.push({ kind: 'queue_busy', runningJob })
  }

  const missingLines = costLines.filter((line) => line.shortfall > 0)
  if (missingLines.length > 0) {
    blockers.push({ kind: 'missing_resources', lines: missingLines })
  }

  return { costLines, blockers, canOrder: blockers.length === 0 }
}

/**
 * How far a running construction or upgrade is at an instant.
 */
export type ConstructionJobProgress = {
  /** Fraction done, from 0 to 1. */
  progress: number
  /** Milliseconds left until the finish, 0 once it is past. */
  remainingMs: number
}

/**
 * Computes the progress of a building's running construction or upgrade.
 *
 * @param building The building.
 * @param nowMs The instant, in epoch milliseconds.
 * @returns The progress, or `null` when the building is idle or its instants are not usable.
 */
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

/**
 * Formats a duration for the construction panels, with its two largest units: `45s`, `3m 05s`,
 * `1h 02m` or `2d 04h`.
 *
 * @param totalSeconds Whole seconds; a fraction is rounded up, so a countdown never shows 0s
 *   before its finish.
 * @returns The formatted duration.
 */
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

/** How each building status reads in the panels. */
const buildingStatusLabels: Record<BuildingRow['status'], string> = {
  constructing: 'Under construction',
  idle: 'Idle',
  upgrading: 'Upgrading',
}

/**
 * @param status A building status of the snapshot.
 * @returns Its label, such as `Under construction`.
 */
export function buildingStatusLabel(status: BuildingRow['status']): string {
  return buildingStatusLabels[status]
}
