import type { Quantity } from '../quantity.js'
import type { MiningReturnReason } from './operation.js'
import type { MiningLaunchRefusal } from './transitions.js'

/**
 * `occupied_destination`: another rig was mining there, so the rig turned back.
 * `depleted_destination` is only given for an operation that reserved nothing at its launch.
 */
export type MiningArrivalOutcome =
  'started_mining' | 'occupied_destination' | 'depleted_destination'

interface MiningRigArrivedEntry {
  readonly kind: 'mining_rig_arrived'
  readonly occurredAt: number
  readonly operationId: string
  readonly asteroidId: string
  readonly outcome: MiningArrivalOutcome
}

/** A rig that comes home empty writes no entry. */
interface MiningRigReturnedEntry {
  readonly kind: 'mining_rig_returned'
  readonly occurredAt: number
  readonly operationId: string
  readonly asteroidId: string
  /** `null` after a recall. */
  readonly returnReason: MiningReturnReason | null
  /** Never empty. */
  readonly cargo: ReadonlyMap<string, Quantity>
}

/** A waiting trip whose launch was refused. */
interface MiningTripDroppedEntry {
  readonly kind: 'mining_trip_dropped'
  readonly occurredAt: number
  readonly asteroidId: string
  readonly reason: MiningLaunchRefusal['code']
}

export type MiningJournalEntry =
  MiningRigArrivedEntry | MiningRigReturnedEntry | MiningTripDroppedEntry
