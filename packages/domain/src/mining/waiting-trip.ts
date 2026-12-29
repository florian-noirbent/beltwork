import type { Point } from '../geometry/point.js'
import type { AsteroidVisit } from './occupancy.js'

/**
 * A mining trip that waits for a rig to come home, and for the station's other rig to leave the
 * asteroid.
 */
export interface WaitingTrip {
  /** Also the id of the operation it becomes. */
  readonly id: string
  readonly asteroidId: string
}

/** A copy of an asteroid's row, which the settle holds locked while a rule may change it. */
export interface LockedAsteroid {
  readonly id: string
  readonly templateId: string
  /** It drifts, so a trip flies to where it is at its launch. */
  readonly positionAt: (at: number) => Point
  /** Units that no operation holds. */
  readonly remainingUnits: number
  readonly isDepleted: boolean
  /** What the player last knew of it, or `null` without a scan. */
  readonly scannedUnits: number | null
  /** Of the rigs of every station, as they were stored before this settle. */
  readonly visits: readonly AsteroidVisit[]
  /** The last instant at which this settle moved units, or `null`. */
  readonly changedAt: number | null
}
