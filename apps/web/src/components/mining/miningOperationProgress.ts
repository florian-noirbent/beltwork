import type { ActiveMiningOperationRow } from '../../types/app'

export function statusLabel(status: ActiveMiningOperationRow['status']): string {
  if (status === 'flying_to_destination') {
    return 'Flying toward destination'
  }

  if (status === 'mining') {
    return 'Mining'
  }

  return 'Returning'
}

export function operationProgress(operation: ActiveMiningOperationRow, nowMs: number): number {
  const phaseStartedAtMs = Date.parse(operation.phaseStartedAt)
  const phaseFinishAtMs = operation.phaseFinishAt ? Date.parse(operation.phaseFinishAt) : Number.NaN
  if (!Number.isFinite(phaseStartedAtMs) || !Number.isFinite(phaseFinishAtMs)) {
    return 0
  }

  const totalDuration = Math.max(1, phaseFinishAtMs - phaseStartedAtMs)
  const elapsed = Math.max(0, nowMs - phaseStartedAtMs)
  return Math.max(0, Math.min(1, elapsed / totalDuration))
}

export function liveMiningRemaining(
  operation: ActiveMiningOperationRow,
  progress: number,
): number | null {
  if (operation.status !== 'mining') {
    return null
  }

  if (operation.asteroidRemainingUnitsAtMiningStart === null) {
    return null
  }

  const consumed = Math.floor(operation.quantityTarget * progress)
  return Math.max(0, operation.asteroidRemainingUnitsAtMiningStart - consumed)
}

export function liveCargoAmount(operation: ActiveMiningOperationRow, progress: number): number {
  if (operation.status !== 'mining') {
    return operation.quantity
  }

  const remainingDelta = Math.max(0, operation.quantityTarget - operation.quantity)
  const interpolated = operation.quantity + Math.floor(remainingDelta * progress)
  return Math.max(operation.quantity, Math.min(operation.quantityTarget, interpolated))
}
