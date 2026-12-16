import type { Point } from '../geometry/point.js'
import type { Quantity } from '../quantity.js'
import { allocateResourceBreakdown } from './cargo.js'
import { miningDurationMs } from './durations.js'
import { miningHaulUnits } from './haul.js'
import type { MiningRig } from './operation.js'
import { miningTravelMs } from './transitions.js'

/**
 * The preview of a mining trip (roadmap item `P5-06`): what a rig launched now at an asteroid
 * brings home and how long it is away, if nothing recalls it. The web client shows it before a
 * launch. It reads the same functions as the transitions, so for the same inputs it equals what
 * `launchMiningOperation`, `arriveAtAsteroid`, `completeMining` and `returnHome` give
 * (`trip-preview.test.ts` checks it).
 */

/** What `previewMiningTrip` needs: the launch's inputs, as a client knows them. */
export interface MiningTripPreviewInput {
  /** The rig of the docks, for its cargo and its flight speed. */
  readonly rig: Pick<MiningRig, 'cargoUnits' | 'moveSpeedUnitsPerMin'>
  /**
   * Units the rig would mine in one minute (`miningRateUnitsPerMin` of the rig, the docks and the
   * asteroid), greater than zero.
   */
  readonly miningRateUnitsPerMin: number
  /** Position of the station the rig leaves from. */
  readonly stationPosition: Point
  /** Position of the asteroid. */
  readonly asteroidPosition: Point
  /**
   * Units on the asteroid that no operation holds. A client passes its latest scan, so the
   * preview is as current as that scan.
   */
  readonly asteroidRemainingUnits: number
  /** Composition of the asteroid's template, which splits the haul into resources. */
  readonly composition: Readonly<Record<string, number>>
}

/** A trip as `previewMiningTrip` foresees it. Durations are whole milliseconds. */
export interface MiningTripPreview {
  /** Units the launch reserves and the rig brings home (`miningHaulUnits`), at least 1. */
  readonly haulUnits: number
  /** The haul split into whole units per resource key, as the return credits it. */
  readonly cargo: ReadonlyMap<string, Quantity>
  /** One-way flight time (`miningTravelMs`), the same out and back. */
  readonly travelMs: number
  /** Time the rig mines its haul (`miningDurationMs`). */
  readonly miningMs: number
  /** Time from the launch until the rig is home: the flight out, the mining and the flight back. */
  readonly roundTripMs: number
}

/**
 * Foresees a mining trip launched now: its haul, the haul's resources, and the time of each part
 * of the trip.
 *
 * @param input The rig, the mining rate, the two positions, the asteroid's units and its
 *   composition.
 * @returns The preview, or `null` when the launch would reserve nothing, which the launch refuses
 *   with `asteroid_exhausted`.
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
