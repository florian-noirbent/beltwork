import type { Point } from '../geometry/point.js'
import type { MiningJournalEntry } from '../mining/journal.js'
import type { StationCondition } from './conditions.js'
import type { SlowdownReason } from './efficiency.js'
import type { FactoryBlockedReason } from './factory.js'

interface BuildingUpgradeCompletedEntry {
  readonly kind: 'building_upgrade_completed'
  readonly occurredAt: number
  readonly buildingId: string
  readonly buildingType: string
  readonly level: number
}

interface BuildingConstructionCompletedEntry {
  readonly kind: 'building_construction_completed'
  readonly occurredAt: number
  readonly buildingId: string
  readonly buildingType: string
}

export interface TradeTripArrivedEntry {
  readonly kind: 'trade_trip_arrived'
  readonly occurredAt: number
  readonly tripId: string
  readonly hubId: string
  /** Zero when the trip left nothing in transit. */
  readonly releasedCredits: number
}

export interface TradeTripReturnedEntry {
  readonly kind: 'trade_trip_returned'
  readonly occurredAt: number
  readonly tripId: string
  readonly hubId: string
  /** Empty for a trip that only sold. */
  readonly cargo: ReadonlyMap<string, number>
}

export interface DeliveryTripArrivedEntry {
  readonly kind: 'delivery_trip_arrived'
  readonly occurredAt: number
  readonly tripId: string
  readonly contractWeekId: string
  readonly rewardCredits: number
}

export interface DeliveryTripReturnedEntry {
  readonly kind: 'delivery_trip_returned'
  readonly occurredAt: number
  readonly tripId: string
  readonly contractWeekId: string
}

/** The freighter that brought a help crate is home. */
export interface HelpTripReturnedEntry {
  readonly kind: 'help_trip_returned'
  readonly occurredAt: number
  readonly tripId: string
  readonly helpRequestId: string
}

/** A help crate of another player arrived. */
export interface HelpCrateReceivedEntry {
  readonly kind: 'help_crate_received'
  readonly occurredAt: number
  readonly helpRequestId: string
  /** `null` when the sender has deleted their account. */
  readonly senderName: string | null
  readonly cargo: ReadonlyMap<string, number>
}

/**
 * The end of the first cycle of a job, continuous or batch. A batch of one cycle writes only its
 * {@link FactoryBatchFinishedEntry}.
 */
export interface FactoryFirstCycleFinishedEntry {
  readonly kind: 'factory_first_cycle_finished'
  readonly occurredAt: number
  readonly buildingId: string
  readonly buildingType: string
  readonly blueprintId: string
}

/** A continuous job never finishes. */
export interface FactoryBatchFinishedEntry {
  readonly kind: 'factory_batch_finished'
  readonly occurredAt: number
  readonly buildingId: string
  readonly buildingType: string
  readonly blueprintId: string
  readonly cyclesCompleted: number
}

/**
 * The warning of the `factory_blocked` condition, written when the condition begins and not at
 * every retry (see `conditions.ts`).
 */
export interface FactoryBlockedEntry {
  readonly kind: 'factory_blocked'
  readonly occurredAt: number
  readonly buildingId: string
  readonly buildingType: string
  readonly blueprintId: string
  readonly reason: FactoryBlockedReason
}

/** The warning of the `station_throttled` condition. */
export interface StationThrottledEntry {
  readonly kind: 'station_throttled'
  readonly occurredAt: number
  readonly reason: SlowdownReason
  /** Below 1000. */
  readonly stationPermille: number
}

/** The warning of the `storage_over_capacity` condition. */
export interface StorageOverCapacityEntry {
  readonly kind: 'storage_over_capacity'
  readonly occurredAt: number
}

/** The warning of the `resource_dry` condition. */
export interface ResourceDryEntry {
  readonly kind: 'resource_dry'
  readonly occurredAt: number
  readonly resourceKey: string
}

/**
 * Sums up a condition once it has stayed cleared for `STATION_CONDITION_HOLD_MS`: only then is it
 * known that it did not come back.
 */
export interface StationConditionClearedEntry {
  readonly kind: 'station_condition_cleared'
  /** `clearedAt + STATION_CONDITION_HOLD_MS` */
  readonly occurredAt: number
  readonly condition: StationCondition
  readonly openedAt: number
  readonly clearedAt: number
  /** Times the condition began from `openedAt` to `clearedAt`. */
  readonly occurrences: number
}

/** The station parked at the end of its course. */
export interface StationArrivedEntry {
  readonly kind: 'station_arrived'
  readonly occurredAt: number
  readonly position: Point
}

interface VipEndedEntry {
  readonly kind: 'vip_ended'
  readonly occurredAt: number
}

/**
 * Something that happened to a station by itself. The application turns an entry into a journal
 * row. A factory job writes one for its first cycle and none for the next ones, so a long absence
 * gives one entry per change, not one per cycle.
 */
export type StationJournalEntry =
  | BuildingConstructionCompletedEntry
  | BuildingUpgradeCompletedEntry
  | DeliveryTripArrivedEntry
  | DeliveryTripReturnedEntry
  | FactoryBatchFinishedEntry
  | FactoryBlockedEntry
  | FactoryFirstCycleFinishedEntry
  | HelpCrateReceivedEntry
  | HelpTripReturnedEntry
  | MiningJournalEntry
  | ResourceDryEntry
  | StationArrivedEntry
  | StationConditionClearedEntry
  | StationThrottledEntry
  | StorageOverCapacityEntry
  | TradeTripArrivedEntry
  | TradeTripReturnedEntry
  | VipEndedEntry
