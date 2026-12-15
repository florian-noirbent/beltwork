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
 * Something that happened to a station by itself while it was simulated, for the player's journal.
 * The domain says what happened and when; the application turns an entry into a journal row (event
 * type, display text in the player's catalog terms, metadata). Each term of the simulation that
 * writes to the journal adds its own entry kind here: the upgrade completion, and the mining phase
 * end with the arrival and the return of a rig (`MiningJournalEntry`).
 */
export type StationJournalEntry = BuildingUpgradeCompletedEntry | MiningJournalEntry
