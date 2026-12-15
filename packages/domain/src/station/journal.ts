import type { MiningJournalEntry } from '../mining/journal.js'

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
 * Something that happened to a station by itself while it was simulated, for the player's journal.
 * The domain says what happened and when; the application turns an entry into a journal row (event
 * type, display text in the player's catalog terms, metadata). Each term of the simulation that
 * writes to the journal adds its own entry kind here: the construction and upgrade completions,
 * the mining phase end with the arrival and the return of a rig (`MiningJournalEntry`), and the
 * arrival and the return of a trade trip.
 */
export type StationJournalEntry =
  | BuildingConstructionCompletedEntry
  | BuildingUpgradeCompletedEntry
  | MiningJournalEntry
  | TradeTripArrivedEntry
  | TradeTripReturnedEntry
