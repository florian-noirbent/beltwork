import { parseWholeNumberUpTo } from '../../../../components/parseWholeNumber'
import type { StationFactoryBlockedReason, StationFactorySlowdownReason } from '@beltwork/contracts'
import type { CatalogBlueprintEntry } from '../../../../features/catalog/catalog'
import type { FactoryJobRow, InventoryRow, ProductionOrder } from '../../../../types/app'

/** What the factory panel shows, as pure functions of the station snapshot and the catalog. */

export type BlueprintOption = {
  blueprint: CatalogBlueprintEntry
  /** Whether the building's level is below the blueprint's `minBuildingLevel`. */
  isLocked: boolean
}

/** In catalog order. A building under construction (level 0) has every blueprint locked. */
export function blueprintOptions(
  blueprints: readonly CatalogBlueprintEntry[],
  buildingType: string,
  level: number,
): BlueprintOption[] {
  return blueprints
    .filter((blueprint) => blueprint.buildingId === buildingType)
    .map((blueprint) => ({ blueprint, isLocked: level < blueprint.minBuildingLevel }))
}

/** The one the building's job runs, otherwise the first unlocked one. */
export function defaultBlueprintId(
  options: readonly BlueprintOption[],
  job: FactoryJobRow | null,
): string | null {
  if (job && options.some((option) => option.blueprint.id === job.blueprintId)) {
    return job.blueprintId
  }
  return options.find((option) => !option.isLocked)?.blueprint.id ?? null
}

/** From 0 to 1. */
export function cycleProgress(job: FactoryJobRow, nowMs: number): number {
  const window = cycleWindow(job)
  if (window === null) {
    return 0
  }
  const elapsedMs = nowMs - window.startedAtMs
  return Math.max(0, Math.min(1, elapsedMs / Math.max(1, window.durationMs)))
}

/** Rounded up, and never below 0. */
export function cycleSecondsLeft(job: FactoryJobRow, nowMs: number): number | null {
  const window = cycleWindow(job)
  if (window === null) {
    return null
  }
  return Math.max(0, Math.ceil((window.startedAtMs + window.durationMs - nowMs) / 1000))
}

/**
 * Rounded up. It includes the building's speed and the station factor that the cycle started with
 * (ADR-0007, section 7).
 */
export function cycleDurationSeconds(job: FactoryJobRow): number | null {
  const window = cycleWindow(job)
  return window === null ? null : Math.ceil(window.durationMs / 1000)
}

function cycleWindow(job: FactoryJobRow): { startedAtMs: number; durationMs: number } | null {
  if (job.status !== 'running' || job.cycleStartedAt === null || job.cycleFinishAt === null) {
    return null
  }
  const startedAtMs = Date.parse(job.cycleStartedAt)
  const finishAtMs = Date.parse(job.cycleFinishAt)
  if (!Number.isFinite(startedAtMs) || !Number.isFinite(finishAtMs)) {
    return null
  }
  return { startedAtMs, durationMs: finishAtMs - startedAtMs }
}

export type InputShortage = {
  resourceId: string
  needed: number
  held: number
}

/**
 * A reason the job is blocked (ADR-0006, section 5), or the reason the station runs its cycles
 * slower (ADR-0007, section 7).
 */
export type FactorySpeedIssue =
  | { kind: 'blocked'; reason: 'missing_inputs'; shortages: InputShortage[] }
  | { kind: 'blocked'; reason: Exclude<StationFactoryBlockedReason, 'missing_inputs'> }
  | { kind: 'slowed'; reason: StationFactorySlowdownReason }

/**
 * The blocked reason first. The list of missing inputs may be empty when the inventory changed
 * since the snapshot.
 */
export function factorySpeedIssues(
  job: FactoryJobRow,
  blueprint: CatalogBlueprintEntry | undefined,
  inventory: readonly InventoryRow[],
): FactorySpeedIssue[] {
  const issues: FactorySpeedIssue[] = []
  if (job.status === 'blocked') {
    if (job.blockedReason === 'missing_inputs') {
      issues.push({
        kind: 'blocked',
        reason: 'missing_inputs',
        shortages: blueprint ? inputShortages(blueprint, inventory) : [],
      })
    } else if (job.blockedReason !== null) {
      issues.push({ kind: 'blocked', reason: job.blockedReason })
    }
  }
  if (job.slowdownReason !== null) {
    issues.push({ kind: 'slowed', reason: job.slowdownReason })
  }
  return issues
}

function inputShortages(
  blueprint: CatalogBlueprintEntry,
  inventory: readonly InventoryRow[],
): InputShortage[] {
  const heldByResource = new Map(inventory.map((row) => [row.resourceKey, row.amount]))
  return blueprint.inputs
    .map((input) => ({
      resourceId: input.resourceId,
      needed: input.amount,
      held: heldByResource.get(input.resourceId) ?? 0,
    }))
    .filter((line) => line.held < line.needed)
}

export type ProductionMode = ProductionOrder['mode']

/** `null` for a text that is not a whole number from 1 to the largest batch. */
export function parseBatchCount(text: string, maxBatchCycles: number): number | null {
  return parseWholeNumberUpTo(text, maxBatchCycles)
}

export function toProductionOrder(
  blueprintId: string | null,
  mode: ProductionMode,
  batchCountText: string,
  maxBatchCycles: number,
): ProductionOrder | null {
  if (blueprintId === null) {
    return null
  }
  if (mode === 'continuous') {
    return { blueprintId, mode }
  }
  const batchCount = parseBatchCount(batchCountText, maxBatchCycles)
  return batchCount === null ? null : { blueprintId, mode, batchCount }
}
