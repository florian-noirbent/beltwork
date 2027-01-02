import { t } from '@lingui/core/macro'
import { miningOperationHomeAt, previewMiningTrip, type MiningTripPreview } from '@beltwork/domain'
import type { ActiveMiningOperationRow, MapAsteroid, MiningRigRow } from '../../types/app'
import { formatDuration } from '../formatDuration'
import { launchMiningRateUnitsPerMin } from './miningRate'
import { dateLocale } from '../../i18n/format'

/** If nothing recalls the rig. It dates the phases as the server's transitions do. */
export function operationHomeAtMs(operation: ActiveMiningOperationRow): number | null {
  const phaseFinishAt =
    operation.phaseFinishAt === null ? Number.NaN : Date.parse(operation.phaseFinishAt)
  if (!Number.isFinite(phaseFinishAt)) {
    return null
  }
  return miningOperationHomeAt({
    phase: operation.status,
    phaseFinishAt,
    quantityTarget: operation.quantityTarget,
    miningRateUnitsPerMin: operation.miningRateUnitsPerMin,
    travelMs: operation.travelMs,
  })
}

export function phaseEndLabel(status: ActiveMiningOperationRow['status']): string {
  switch (status) {
    case 'flying_to_destination':
      return t`Reaches the asteroid`
    case 'mining':
      return t`Done mining`
    case 'returning':
      return t`Home`
  }
}

/** What the station knows of a launch it has not made. */
type TripPreviewSource = {
  /** `null` without built docks. */
  miningRig: MiningRigRow | null
  /** `null` without built docks. */
  docksMiningRateUnitsPerMin: number | null
  /** `null` until the station snapshot has loaded. */
  station: { x: number; y: number } | null
  asteroid: MapAsteroid
}

/**
 * - `unknown`: a part of the inputs is missing (no built docks, no station yet, or no scan).
 * - `exhausted`: the player's last scan found no units left.
 */
export type TripPreviewResult =
  { kind: 'unknown' } | { kind: 'exhausted' } | { kind: 'trip'; preview: MiningTripPreview }

/**
 * The domain function whose result equals the server's launch for the same inputs. The units are
 * those of the player's last scan: another player's launch since then may leave fewer.
 */
export function previewTripToAsteroid(source: TripPreviewSource): TripPreviewResult {
  const { asteroid, miningRig, station } = source
  const rate = launchMiningRateUnitsPerMin(
    source.docksMiningRateUnitsPerMin,
    asteroid.yieldMultiplier,
  )
  if (
    miningRig === null ||
    station === null ||
    rate === null ||
    !asteroid.isScanned ||
    asteroid.scannedRemainingUnits === undefined ||
    asteroid.composition === undefined
  ) {
    return { kind: 'unknown' }
  }

  const preview = previewMiningTrip({
    rig: miningRig,
    miningRateUnitsPerMin: rate,
    stationPosition: station,
    asteroidPosition: { x: asteroid.x, y: asteroid.y },
    asteroidRemainingUnits: asteroid.scannedRemainingUnits,
    composition: asteroid.composition,
  })
  return preview === null ? { kind: 'exhausted' } : { kind: 'trip', preview }
}

const arrivalTimeFormat = new Intl.DateTimeFormat(dateLocale(), {
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
})

/** How long from now, and the clock time. */
export function formatArrival(atMs: number, nowMs: number): string {
  return t`in ${formatDuration((atMs - nowMs) / 1000)} (${arrivalTimeFormat.format(atMs)})`
}
