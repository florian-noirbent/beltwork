import {
  assertMiningOperation,
  isMiningOperationActive,
  type MiningOperation,
  type MiningPhase,
  type MiningReturnReason,
} from '@beltwork/domain'
import type { miningOperations } from '../db/schema.js'

type MiningOperationRow = typeof miningOperations.$inferSelect

/**
 * The columns of a `mining_operations` row that the station repository reads, with the template
 * of the operation's asteroid, which it joins from `asteroid`.
 */
export type StoredMiningOperation = Pick<
  MiningOperationRow,
  | 'id'
  | 'asteroidId'
  | 'status'
  | 'startedAt'
  | 'phaseStartedAt'
  | 'phaseFinishAt'
  | 'completedAt'
  | 'cargoCapacity'
  | 'travelMs'
  | 'miningRateUnitsPerMin'
  | 'quantity'
  | 'quantityTarget'
  | 'returnReason'
  | 'estimatedAsteroidRemainingUnits'
  | 'asteroidRemainingUnitsAtLaunch'
> & { readonly asteroidTemplateId: string }

/**
 * Turns a stored operation into an operation of the domain.
 *
 * @param row Stored operation and its asteroid's template.
 * @returns The operation, its invariants checked.
 * @throws DomainError `invalid_mining_operation` for a row that breaks one.
 */
export function miningOperationFromRow(row: StoredMiningOperation): MiningOperation {
  const operation: MiningOperation = {
    id: row.id,
    asteroidId: row.asteroidId,
    asteroidTemplateId: row.asteroidTemplateId,
    phase: row.status as MiningPhase,
    startedAt: row.startedAt.getTime(),
    phaseStartedAt: row.phaseStartedAt.getTime(),
    phaseFinishAt: row.phaseFinishAt?.getTime() ?? null,
    completedAt: row.completedAt?.getTime() ?? null,
    cargoCapacity: row.cargoCapacity,
    travelMs: row.travelMs,
    miningRateUnitsPerMin: row.miningRateUnitsPerMin,
    quantity: row.quantity,
    quantityTarget: row.quantityTarget,
    returnReason: row.returnReason as MiningReturnReason | null,
    estimatedAsteroidRemainingUnits: row.estimatedAsteroidRemainingUnits,
    asteroidRemainingUnitsAtLaunch: row.asteroidRemainingUnitsAtLaunch,
  }
  assertMiningOperation(operation)
  return operation
}

/**
 * The columns of an operation that a phase end or a recall may change. `due_at` is the end of the
 * phase while the operation is active, and `null` once it is complete.
 *
 * @param operation An operation of the domain.
 * @returns The values of those columns.
 */
export function miningOperationChangingColumns(operation: MiningOperation) {
  return {
    status: operation.phase,
    phaseStartedAt: new Date(operation.phaseStartedAt),
    phaseFinishAt: operation.phaseFinishAt === null ? null : new Date(operation.phaseFinishAt),
    completedAt: operation.completedAt === null ? null : new Date(operation.completedAt),
    dueAt:
      isMiningOperationActive(operation) && operation.phaseFinishAt !== null
        ? new Date(operation.phaseFinishAt)
        : null,
    quantity: operation.quantity,
    quantityTarget: operation.quantityTarget,
    returnReason: operation.returnReason,
  }
}

/**
 * The columns of a new operation's row, its station and dates aside.
 *
 * @param operation The operation a launch created.
 * @returns The values of the row.
 */
export function miningOperationInsertColumns(operation: MiningOperation) {
  return {
    id: operation.id,
    asteroidId: operation.asteroidId,
    startedAt: new Date(operation.startedAt),
    cargoCapacity: operation.cargoCapacity,
    travelMs: operation.travelMs,
    miningRateUnitsPerMin: operation.miningRateUnitsPerMin,
    estimatedAsteroidRemainingUnits: operation.estimatedAsteroidRemainingUnits,
    asteroidRemainingUnitsAtLaunch: operation.asteroidRemainingUnitsAtLaunch,
    ...miningOperationChangingColumns(operation),
  }
}

/**
 * Checks whether a later state of an operation changes a stored column. The columns a launch fixes
 * never change, so only the changing ones are compared.
 *
 * @param before Operation as loaded.
 * @param after Operation to store, with the same id.
 * @returns `true` when at least one stored column differs.
 */
export function miningOperationChanged(before: MiningOperation, after: MiningOperation): boolean {
  return (
    before.phase !== after.phase ||
    before.phaseStartedAt !== after.phaseStartedAt ||
    before.phaseFinishAt !== after.phaseFinishAt ||
    before.completedAt !== after.completedAt ||
    before.quantity !== after.quantity ||
    before.quantityTarget !== after.quantityTarget ||
    before.returnReason !== after.returnReason
  )
}
