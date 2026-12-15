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
 * Something that happened to a station by itself while it was simulated, for the player's journal.
 * The domain says what happened and when; the application turns an entry into a journal row (event
 * type, display text in the player's catalog terms, metadata). Each term of the simulation that
 * writes to the journal adds its own entry kind here: the construction and upgrade completions, and the mining phase
 * end with the arrival and the return of a rig (`MiningJournalEntry`).
 */
export type StationJournalEntry =
  BuildingConstructionCompletedEntry | BuildingUpgradeCompletedEntry | MiningJournalEntry
