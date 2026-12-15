import type { StationFactoryBlockedReason, StationFactorySlowdownReason } from '@beltwork/contracts'
import type { CatalogBlueprintEntry } from '../../../../features/catalog/catalog'
import type { FactoryJobRow, InventoryRow, ProductionOrder } from '../../../../types/app'

/**
 * What the factory panel shows, computed from the station snapshot and the catalog. Pure
 * functions only: the components of this folder render their results.
 */

/** A blueprint the building may list, and whether its level runs it yet. */
export type BlueprintOption = {
  blueprint: CatalogBlueprintEntry
  /** `true` while the building's level is below the blueprint's `minBuildingLevel`. */
  isLocked: boolean
}

/**
 * Lists the blueprints a building type runs, in catalog order, each locked while the building's
 * level is below its minimum. A building under construction (level 0) has every blueprint locked.
 *
 * @param blueprints Every blueprint of the catalog.
 * @param buildingType The building type id, such as `refinery`.
 * @param level The building's level.
 * @returns The options of the blueprint picker.
 */
export function blueprintOptions(
  blueprints: readonly CatalogBlueprintEntry[],
  buildingType: string,
  level: number,
): BlueprintOption[] {
  return blueprints
    .filter((blueprint) => blueprint.buildingId === buildingType)
    .map((blueprint) => ({ blueprint, isLocked: level < blueprint.minBuildingLevel }))
}

/**
 * The blueprint the picker selects first: the one the building's job runs, when the building
 * lists it, otherwise the first unlocked one.
 *
 * @param options The picker options.
 * @param job The building's job, or `null`.
 * @returns A blueprint id, or `null` when every option is locked or there is none.
 */
export function defaultBlueprintId(
  options: readonly BlueprintOption[],
  job: FactoryJobRow | null,
): string | null {
  if (job && options.some((option) => option.blueprint.id === job.blueprintId)) {
    return job.blueprintId
  }
  return options.find((option) => !option.isLocked)?.blueprint.id ?? null
}

/**
 * Fraction of the running cycle that has elapsed at `nowMs`, between `cycleStartedAt` and
 * `cycleFinishAt`.
 *
 * @param job The job.
 * @param nowMs The time to draw for, in milliseconds since the epoch.
 * @returns A number from 0 to 1, and 0 when no cycle runs.
 */
export function cycleProgress(job: FactoryJobRow, nowMs: number): number {
  const window = cycleWindow(job)
  if (window === null) {
    return 0
  }
  const elapsedMs = nowMs - window.startedAtMs
  return Math.max(0, Math.min(1, elapsedMs / Math.max(1, window.durationMs)))
}

/**
 * Whole seconds until the running cycle ends, rounded up, and never below 0.
 *
 * @param job The job.
 * @param nowMs The current time, in milliseconds since the epoch.
 * @returns The seconds left, or `null` when no cycle runs.
 */
export function cycleSecondsLeft(job: FactoryJobRow, nowMs: number): number | null {
  const window = cycleWindow(job)
  if (window === null) {
    return null
  }
  return Math.max(0, Math.ceil((window.startedAtMs + window.durationMs - nowMs) / 1000))
}

/**
 * Duration of the running cycle in whole seconds, rounded up. It includes the building's speed
 * and the station factor that the cycle started with (ADR-0007, section 7).
 *
 * @param job The job.
 * @returns The seconds, or `null` when no cycle runs.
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

/** An input of one cycle that the station holds too little of. */
export type InputShortage = {
  resourceId: string
  /** Units one cycle takes. */
  needed: number
  /** Units the station holds. */
  held: number
}

/**
 * One reason why a factory does not produce at full speed: a reason its job is blocked
 * (ADR-0006, section 5), or the reason the station runs its cycles slower (ADR-0007, section 7).
 */
export type FactorySpeedIssue =
  | { kind: 'blocked'; reason: 'missing_inputs'; shortages: InputShortage[] }
  | { kind: 'blocked'; reason: Exclude<StationFactoryBlockedReason, 'missing_inputs'> }
  | { kind: 'slowed'; reason: StationFactorySlowdownReason }

/**
 * Lists why a job does not produce at full speed, the blocked reason first. A job blocked on
 * `missing_inputs` lists the inputs of one cycle that the inventory lacks; the list may be empty
 * when the inventory changed since the snapshot. A job without a reason gives an empty list.
 *
 * @param job The job.
 * @param blueprint Its blueprint from the catalog, or `undefined` when the catalog does not list it.
 * @param inventory The station inventory.
 * @returns The issues, possibly none.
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

/** The run mode a player picks for a new job. */
export type ProductionMode = ProductionOrder['mode']

/**
 * Reads the batch count the player typed.
 *
 * @param text The input's value.
 * @param maxBatchCycles The catalog's largest batch.
 * @returns The whole number from 1 to `maxBatchCycles`, or `null` for anything else.
 */
export function parseBatchCount(text: string, maxBatchCycles: number): number | null {
  const trimmed = text.trim()
  if (!/^\d+$/.test(trimmed)) {
    return null
  }
  const count = Number(trimmed)
  return count >= 1 && count <= maxBatchCycles ? count : null
}

/**
 * Builds the order the form sends, when it is complete.
 *
 * @param blueprintId The selected blueprint, or `null`.
 * @param mode The selected mode.
 * @param batchCountText The batch count input's value, read only in `batch` mode.
 * @param maxBatchCycles The catalog's largest batch.
 * @returns The order, or `null` without a blueprint or with an invalid batch count.
 */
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

/**
 * Formats a duration for the panel: `45 s`, `1 min 30 s`, `2 h 5 min`.
 *
 * @param totalSeconds Whole seconds, 0 or more.
 * @returns The text.
 */
export function formatDuration(totalSeconds: number): string {
  const seconds = Math.max(0, Math.round(totalSeconds))
  const hours = Math.floor(seconds / 3600)
  const minutes = Math.floor((seconds % 3600) / 60)
  const rest = seconds % 60
  if (hours > 0) {
    return minutes > 0 ? `${hours} h ${minutes} min` : `${hours} h`
  }
  if (minutes > 0) {
    return rest > 0 ? `${minutes} min ${rest} s` : `${minutes} min`
  }
  return `${rest} s`
}
