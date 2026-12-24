import {
  assertMiningOperation,
  type MiningOperation,
  type MiningPhase,
  type MiningReturnReason,
} from '@beltwork/domain'
import type { miningOperations } from '../db/schema.js'

type MiningOperationRow = typeof miningOperations.$inferSelect

/** With the template of the operation's asteroid, joined from `asteroid`. */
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

export function miningOperationChangingColumns(operation: MiningOperation) {
  return {
    status: operation.phase,
    phaseStartedAt: new Date(operation.phaseStartedAt),
    phaseFinishAt: operation.phaseFinishAt === null ? null : new Date(operation.phaseFinishAt),
    completedAt: operation.completedAt === null ? null : new Date(operation.completedAt),
    quantity: operation.quantity,
    quantityTarget: operation.quantityTarget,
    returnReason: operation.returnReason,
  }
}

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

/** Only the columns that can change are compared. */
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
