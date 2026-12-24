import type { Point } from '../geometry/point.js'
import type { Quantity } from '../quantity.js'
import { allocateResourceBreakdown } from './cargo.js'
import { miningDurationMs } from './durations.js'
import { miningHaulUnits } from './haul.js'
import type { MiningRig } from './operation.js'
import { miningTravelMs } from './transitions.js'

export interface MiningTripPreviewInput {
  readonly rig: Pick<MiningRig, 'cargoUnits' | 'moveSpeedUnitsPerMin'>
  readonly miningRateUnitsPerMin: number
  readonly stationPosition: Point
  readonly asteroidPosition: Point
  /** A client passes its latest scan. */
  readonly asteroidRemainingUnits: number
  readonly composition: Readonly<Record<string, number>>
}

export interface MiningTripPreview {
  readonly haulUnits: number
  /** The haul as the return credits it. */
  readonly cargo: ReadonlyMap<string, Quantity>
  /** The same out and back. */
  readonly travelMs: number
  readonly miningMs: number
  readonly roundTripMs: number
}

/**
 * What `launchMiningOperation` and the later transitions would give now, if nothing recalls the
 * rig.
 */
export function previewMiningTrip(input: MiningTripPreviewInput): MiningTripPreview | null {
  const haulUnits = miningHaulUnits(input.rig.cargoUnits, input.asteroidRemainingUnits)
  if (haulUnits <= 0) {
    return null
  }

  const travelMs = miningTravelMs({
    rig: input.rig,
    stationPosition: input.stationPosition,
    asteroidPosition: input.asteroidPosition,
  })
  const miningMs = miningDurationMs(haulUnits, input.miningRateUnitsPerMin)
  return {
    haulUnits,
    cargo: allocateResourceBreakdown(haulUnits, input.composition),
    travelMs,
    miningMs,
    roundTripMs: travelMs + miningMs + travelMs,
  }
}
