import { miningOperationHomeAt, previewMiningTrip, type MiningTripPreview } from '@beltwork/domain'
import type { ActiveMiningOperationRow, MapAsteroid, MiningRigRow } from '../../types/app'
import { formatDuration } from '../formatDuration'
import { launchMiningRateUnitsPerMin } from './miningRate'

/**
 * The instant a rig is home if nothing recalls it, from its row of the station snapshot. It is
 * `miningOperationHomeAt` of `@beltwork/domain`, which dates the phases that follow the current
 * one as the server's transitions do.
 *
 * @param operation An active operation of the station snapshot.
 * @returns Epoch milliseconds, or `null` when the phase has no finish or an unreadable one.
 */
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

/**
 * What ends the current phase of a rig: the arrival at the asteroid, the end of the mining or the
 * return home.
 *
 * @param status The operation's phase.
 * @returns A label that reads before `in <duration>`, such as `Reaches the asteroid`.
 */
export function phaseEndLabel(status: ActiveMiningOperationRow['status']): string {
  switch (status) {
    case 'flying_to_destination':
      return 'Reaches the asteroid'
    case 'mining':
      return 'Done mining'
    case 'returning':
      return 'Home'
  }
}

/** What the station knows of a launch it has not made, for `previewTripToAsteroid`. */
export type TripPreviewSource = {
  /** The rig of the docks, `null` without built docks. */
  miningRig: MiningRigRow | null
  /** `docks_mining_rate_units_per_min` of the station snapshot, `null` without built docks. */
  docksMiningRateUnitsPerMin: number | null
  /** The player's station, `null` until the station snapshot has loaded. */
  station: { x: number; y: number } | null
  /** The asteroid as the map shows it. */
  asteroid: MapAsteroid
}

/**
 * The preview of a launch at an asteroid, or why there is none.
 *
 * - `unknown`: the station has no built docks or has not loaded, or the player has not scanned
 *   the asteroid, so a part of the inputs is missing.
 * - `exhausted`: the player's last scan found no units left, so the launch would reserve nothing.
 * - `trip`: the preview.
 */
export type TripPreviewResult =
  { kind: 'unknown' } | { kind: 'exhausted' } | { kind: 'trip'; preview: MiningTripPreview }

/**
 * Previews a launch now at an asteroid with `previewMiningTrip` of `@beltwork/domain`, the function
 * whose result equals the server's launch for the same inputs. The rate is the one the panel shows
 * (`launchMiningRateUnitsPerMin`), and the units are those of the player's last scan, so the
 * preview is as current as that scan: another player's launch since then may leave fewer units.
 *
 * @param source The station's rig, docks rate and position, and the asteroid.
 * @returns The preview, or why there is none.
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

/** Formats the clock time of an arrival, in the reader's locale and time zone. */
const arrivalTimeFormat = new Intl.DateTimeFormat(undefined, {
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
})

/**
 * Formats when a rig gets somewhere: how long from now, and the clock time.
 *
 * @param atMs The instant, in epoch milliseconds.
 * @param nowMs The panel's clock, in epoch milliseconds.
 * @returns Such as `in 4 min 30 s (12:04:30)`; a past instant reads `in 0 s`, until the next
 *   snapshot moves the rig on.
 */
export function formatArrival(atMs: number, nowMs: number): string {
  return `in ${formatDuration((atMs - nowMs) / 1000)} (${arrivalTimeFormat.format(atMs)})`
}
