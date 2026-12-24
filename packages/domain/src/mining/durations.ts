const MS_PER_MINUTE = 60_000

export function travelDurationMs(distanceUnits: number, moveSpeedUnitsPerMin: number): number {
  if (!Number.isFinite(distanceUnits) || distanceUnits <= 0) {
    return 0
  }

  return Math.max(0, Math.ceil((distanceUnits / moveSpeedUnitsPerMin) * MS_PER_MINUTE))
}

export function miningDurationMs(quantityUnits: number, miningRateUnitsPerMin: number): number {
  if (!Number.isFinite(quantityUnits) || quantityUnits <= 0) {
    return 0
  }

  return Math.max(0, Math.ceil((quantityUnits / miningRateUnitsPerMin) * MS_PER_MINUTE))
}

export function minedQuantityByElapsedMs(
  elapsedMs: number,
  quantityTarget: number,
  miningRateUnitsPerMin: number,
): number {
  if (quantityTarget <= 0 || elapsedMs <= 0) {
    return 0
  }
  if (elapsedMs >= miningDurationMs(quantityTarget, miningRateUnitsPerMin)) {
    return quantityTarget
  }

  const mined = Math.floor((elapsedMs / MS_PER_MINUTE) * miningRateUnitsPerMin)
  return Math.max(0, Math.min(quantityTarget, mined))
}
