import type { Quantity } from '../quantity.js'
import type { MiningReturnReason } from './operation.js'

/**
 * What a rig found when it reached its asteroid:
 *
 * - `started_mining`: it started to mine.
 * - `occupied_destination`: another rig was mining the asteroid, so it turned home.
 * - `depleted_destination`: nothing was left to mine, so it turned home.
 */
export type MiningArrivalOutcome =
  'started_mining' | 'occupied_destination' | 'depleted_destination'

/** A rig reached its asteroid (`arriveAtAsteroid`). */
export interface MiningRigArrivedEntry {
  readonly kind: 'mining_rig_arrived'
  /** Instant of the arrival, in whole milliseconds since the epoch. */
  readonly occurredAt: number
  readonly operationId: string
  readonly asteroidId: string
  readonly outcome: MiningArrivalOutcome
}

/** A rig came home with cargo (`returnHome`). A rig that comes home empty writes no entry. */
export interface MiningRigReturnedEntry {
  readonly kind: 'mining_rig_returned'
  /** Instant the rig was home, in whole milliseconds since the epoch. */
  readonly occurredAt: number
  readonly operationId: string
  readonly asteroidId: string
  /** Why the rig flew home, or `null` after a recall. */
  readonly returnReason: MiningReturnReason | null
  /** Units credited to the station, per resource key, never empty. */
  readonly cargo: ReadonlyMap<string, Quantity>
}

/**
 * Something that happened to a mining operation by itself, for the player's journal. Like a
 * `StationJournalEntry`, it says what happened and when, and the application turns it into a
 * journal row. Roadmap item `P5-09` adds these kinds to `StationJournalEntry` when mining joins the
 * station simulation.
 */
export type MiningJournalEntry = MiningRigArrivedEntry | MiningRigReturnedEntry
