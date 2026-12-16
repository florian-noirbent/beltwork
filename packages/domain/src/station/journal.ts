import type { MiningJournalEntry } from '../mining/journal.js'
import type { FactoryBlockedReason } from './factory.js'

/**
 * A building finished an upgrade and reached its next level.
 */
export interface BuildingUpgradeCompletedEntry {
  readonly kind: 'building_upgrade_completed'
  /** Instant of the change: the upgrade's `finishAt`, in whole milliseconds since the epoch. */
  readonly occurredAt: number
  /** Id of the building. */
  readonly buildingId: string
  /** Building id in `buildings.json`, such as `refinery`. */
  readonly buildingType: string
  /** Level the building reached. */
  readonly level: number
}

/**
 * A building finished its construction and reached level 1. It is the entry of a construction,
 * as `BuildingUpgradeCompletedEntry` is the entry of an upgrade.
 */
export interface BuildingConstructionCompletedEntry {
  readonly kind: 'building_construction_completed'
  /** Instant of the change: the construction's `finishAt`, in whole milliseconds since the epoch. */
  readonly occurredAt: number
  /** Id of the building. */
  readonly buildingId: string
  /** Building id in `buildings.json`, such as `refinery`. */
  readonly buildingType: string
}

/**
 * A freighter reached its hub: the net proceeds its trip left in transit moved to the wallet
 * (ADR-0009, section 5).
 */
export interface TradeTripArrivedEntry {
  readonly kind: 'trade_trip_arrived'
  /** Instant of the change: the trip's `arriveAt`, in whole milliseconds since the epoch. */
  readonly occurredAt: number
  readonly tripId: string
  /** Hub id in `hubs.json`. */
  readonly hubId: string
  /** Credits moved from transit to the wallet, zero when the trip left nothing in transit. */
  readonly releasedCredits: number
}

/**
 * A freighter came home from its hub: the goods its trip bought entered the inventory, above the
 * storage capacity too (D7), and the freighter is free again (ADR-0009, section 5).
 */
export interface TradeTripReturnedEntry {
  readonly kind: 'trade_trip_returned'
  /** Instant of the change: the trip's `returnAt`, in whole milliseconds since the epoch. */
  readonly occurredAt: number
  readonly tripId: string
  /** Hub id in `hubs.json`. */
  readonly hubId: string
  /** Units that entered the inventory, by resource id; empty for a trip that only sold. */
  readonly cargo: ReadonlyMap<string, number>
}

/**
 * A freighter met the week's cycler: the reward of its delivery lines moved from transit to the
 * wallet (ADR-0011, section 7).
 */
export interface DeliveryTripArrivedEntry {
  readonly kind: 'delivery_trip_arrived'
  /** Instant of the change: the trip's `arriveAt`, in whole milliseconds since the epoch. */
  readonly occurredAt: number
  readonly tripId: string
  /** Id of the contract week whose cycler the freighter met. */
  readonly contractWeekId: string
  /** The reward of the trip, moved from transit to the wallet: the sum of its line rewards. */
  readonly rewardCredits: number
}

/**
 * A freighter came home empty from the cycler and is free again (ADR-0011, section 7).
 */
export interface DeliveryTripReturnedEntry {
  readonly kind: 'delivery_trip_returned'
  /** Instant of the change: the trip's `returnAt`, in whole milliseconds since the epoch. */
  readonly occurredAt: number
  readonly tripId: string
  /** Id of the contract week whose cycler the freighter met. */
  readonly contractWeekId: string
}

/**
 * A factory job in batch mode ran the last cycle of its target and became `completed` (ADR-0006,
 * section 3). A continuous job never finishes, and a cycle that is not the last writes no entry.
 */
export interface FactoryBatchFinishedEntry {
  readonly kind: 'factory_batch_finished'
  /** Instant of the change: the end of the last cycle, in whole milliseconds since the epoch. */
  readonly occurredAt: number
  /** Id of the building that runs the job. */
  readonly buildingId: string
  /** Building id in `buildings.json`, such as `refinery`. */
  readonly buildingType: string
  /** Blueprint id in `blueprints.json`. */
  readonly blueprintId: string
  /** Cycles the batch ran: its target. */
  readonly cyclesCompleted: number
}

/**
 * A factory job became blocked (ADR-0006, section 5): the start pass could not start its next
 * cycle, and the job was not blocked for that reason already. A job that stays blocked writes no
 * second entry, however often the start pass tries it again; one that unblocks and blocks again
 * writes one entry per block, and a blocked job whose reason changes writes one with the new
 * reason.
 */
export interface FactoryBlockedEntry {
  readonly kind: 'factory_blocked'
  /** Instant of the change: the instant of the start pass, in whole milliseconds since the epoch. */
  readonly occurredAt: number
  /** Id of the building that runs the job. */
  readonly buildingId: string
  /** Building id in `buildings.json`, such as `refinery`. */
  readonly buildingType: string
  /** Blueprint id in `blueprints.json`. */
  readonly blueprintId: string
  /** Why the job cannot start its next cycle. */
  readonly reason: FactoryBlockedReason
}

/**
 * Something that happened to a station by itself while it was simulated, for the player's journal.
 * The domain says what happened and when; the application turns an entry into a journal row (event
 * type, display text in the player's catalog terms, metadata). Each term of the simulation that
 * writes to the journal adds its own entry kind here: the construction and upgrade completions,
 * the mining phase end with the arrival and the return of a rig (`MiningJournalEntry`), the
 * arrival and the return of a trip to a hub or to the cycler, and the factory changes: a batch that finishes and a job
 * that becomes blocked. A factory cycle that ends or starts writes no entry, so a long absence
 * gives one entry per change of a job, not one per cycle.
 */
export type StationJournalEntry =
  | BuildingConstructionCompletedEntry
  | BuildingUpgradeCompletedEntry
  | DeliveryTripArrivedEntry
  | DeliveryTripReturnedEntry
  | FactoryBatchFinishedEntry
  | FactoryBlockedEntry
  | MiningJournalEntry
  | TradeTripArrivedEntry
  | TradeTripReturnedEntry
